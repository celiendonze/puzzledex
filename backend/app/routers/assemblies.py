from typing import List, Optional
from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import Puzzle, PuzzleAssembly, PuzzleSession
from app.schemas import (
    AssemblyCreate,
    AssemblyUpdate,
    AssemblyFinishRequest,
    AssemblyRead,
    AssemblyDetailRead,
    ManualTimeCreate,
)

router = APIRouter(tags=["Assemblages"])


def _ensure_naive_utc(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    if dt.tzinfo is not None:
        return dt.astimezone(timezone.utc).replace(tzinfo=None)
    return dt


def compute_live_unsaved_seconds(a: PuzzleAssembly, now: Optional[datetime] = None) -> int:
    """Calcule le temps non encore sauvegardé en session pour un chronomètre actif ou en pause."""
    base = a.timer_accumulated_seconds or 0
    if a.timer_started_at:
        ref = now or datetime.utcnow()
        started = _ensure_naive_utc(a.timer_started_at)
        elapsed = max(0, int((ref - started).total_seconds()))
        return base + elapsed
    return base


def finalize_assembly_timer(
    a: PuzzleAssembly,
    db: Session,
    now: Optional[datetime] = None,
    notes: Optional[str] = None,
) -> int:
    """Enregistre le temps chronométré en attente comme session et remet le chrono à zéro."""
    ref = now or datetime.utcnow()
    unsaved = compute_live_unsaved_seconds(a, ref)
    if unsaved > 0:
        session = PuzzleSession(
            puzzle_id=a.puzzle_id,
            assembly_id=a.id,
            started_at=ref - timedelta(seconds=unsaved),
            ended_at=ref,
            duration_seconds=unsaved,
            notes=notes or None,
        )
        db.add(session)
    a.timer_accumulated_seconds = 0
    a.timer_started_at = None
    return unsaved


def get_next_run_number(puzzle: Puzzle) -> int:
    return max((a.run_number for a in puzzle.assemblies), default=0) + 1


def sync_puzzle_status_from_assemblies(puzzle: Puzzle, now: Optional[datetime] = None):
    """Synchronise le statut du puzzle avec l'état réel de ses réalisations."""
    ref = now or datetime.utcnow()
    has_active = any(a.status == "in_progress" for a in puzzle.assemblies)
    has_completed = any(a.status == "completed" for a in puzzle.assemblies)
    if has_active:
        puzzle.status = "in_progress"
    elif has_completed:
        puzzle.status = "completed"
    elif puzzle.status in ("in_progress", "completed"):
        puzzle.status = "in_stash"
    puzzle.updated_at = ref


def format_assembly(a: PuzzleAssembly, now: Optional[datetime] = None) -> dict:
    ref = now or datetime.utcnow()
    total_sec = sum(s.duration_seconds for s in a.sessions)
    timer_started = _ensure_naive_utc(a.timer_started_at)
    timer_started_aware = timer_started.replace(tzinfo=timezone.utc) if timer_started else None
    live_unsaved = compute_live_unsaved_seconds(a, ref)
    return {
        "id": a.id,
        "puzzle_id": a.puzzle_id,
        "run_number": a.run_number,
        "status": a.status,
        "started_at": a.started_at,
        "completed_at": a.completed_at,
        "notes": a.notes,
        "total_duration_seconds": total_sec,
        "sessions_count": len(a.sessions),
        "timer_accumulated_seconds": a.timer_accumulated_seconds or 0,
        "timer_started_at": timer_started_aware,
        "timer_is_running": timer_started is not None,
        "timer_live_unsaved_seconds": live_unsaved,
        "created_at": a.created_at,
        "updated_at": a.updated_at,
        "sessions": sorted(a.sessions, key=lambda s: s.started_at, reverse=True),
    }


@router.post("/api/puzzles/{puzzle_id}/assemblies", response_model=AssemblyDetailRead, status_code=status.HTTP_201_CREATED)
def start_new_assembly(puzzle_id: str, payload: AssemblyCreate, db: Session = Depends(get_db)):
    """Crée une nouvelle réalisation (#N+1) pour ce puzzle et passe son statut à 'en cours'."""
    puzzle = db.query(Puzzle).filter(Puzzle.id == puzzle_id).first()
    if not puzzle:
        raise HTTPException(status_code=404, detail="Puzzle non trouvé")

    now = datetime.utcnow()

    # Clôturer proprement toute réalisation active antérieure (en sauvegardant son chrono éventuel)
    for run in puzzle.assemblies:
        if run.status == "in_progress":
            finalize_assembly_timer(run, db, now)
            run.status = "completed"
            if not run.completed_at:
                run.completed_at = now
            run.updated_at = now

    new_assembly = PuzzleAssembly(
        puzzle_id=puzzle.id,
        run_number=get_next_run_number(puzzle),
        status="in_progress",
        started_at=now,
        notes=payload.notes,
        timer_accumulated_seconds=0,
        timer_started_at=None,
    )
    db.add(new_assembly)

    puzzle.status = "in_progress"
    puzzle.updated_at = now

    db.commit()
    db.refresh(new_assembly)
    return format_assembly(new_assembly)


@router.post("/api/puzzles/{puzzle_id}/manual-time", response_model=AssemblyDetailRead, status_code=status.HTTP_201_CREATED)
def add_manual_time(puzzle_id: str, payload: ManualTimeCreate, db: Session = Depends(get_db)):
    """Ajoute manuellement un temps à un puzzle (soit comme nouvel assemblage terminé, soit à un run existant)."""
    puzzle = db.query(Puzzle).filter(Puzzle.id == puzzle_id).first()
    if not puzzle:
        raise HTTPException(status_code=404, detail="Puzzle non trouvé")

    now = datetime.utcnow()
    started = _ensure_naive_utc(payload.started_at) or now
    ended = started + timedelta(seconds=payload.duration_seconds)

    targeting_existing = bool(payload.assembly_id)
    if payload.assembly_id:
        target_assembly = db.query(PuzzleAssembly).filter(
            PuzzleAssembly.id == payload.assembly_id,
            PuzzleAssembly.puzzle_id == puzzle_id
        ).first()
        if not target_assembly:
            raise HTTPException(status_code=404, detail="Réalisation spécifiée non trouvée")
    else:
        # Si on ajoute du temps en cours sans cible explicite, réutiliser l'assemblage actif s'il existe
        active_run = next((a for a in puzzle.assemblies if a.status == "in_progress"), None)
        if not payload.completed and active_run:
            target_assembly = active_run
            targeting_existing = True
        else:
            target_assembly = PuzzleAssembly(
                puzzle_id=puzzle.id,
                run_number=get_next_run_number(puzzle),
                status="completed" if payload.completed else "in_progress",
                started_at=started,
                completed_at=ended if payload.completed else None,
                notes=payload.notes,
            )
            db.add(target_assembly)
            db.flush()

    session = PuzzleSession(
        puzzle_id=puzzle.id,
        assembly_id=target_assembly.id,
        started_at=started,
        ended_at=ended,
        duration_seconds=payload.duration_seconds,
        notes=payload.notes,
    )
    db.add(session)

    if payload.completed:
        finalize_assembly_timer(target_assembly, db, now)
        target_assembly.status = "completed"
        if not target_assembly.completed_at:
            target_assembly.completed_at = ended
        sync_puzzle_status_from_assemblies(puzzle, now)
    elif not targeting_existing:
        target_assembly.status = "in_progress"
        puzzle.status = "in_progress"
    # Si on cible un assemblage existant avec completed=False, on conserve son statut actuel (completed ou in_progress)

    target_assembly.updated_at = now
    puzzle.updated_at = now

    db.commit()
    db.refresh(target_assembly)
    return format_assembly(target_assembly)


@router.get("/api/puzzles/{puzzle_id}/assemblies", response_model=List[AssemblyRead])
def get_puzzle_assemblies(puzzle_id: str, db: Session = Depends(get_db)):
    puzzle = db.query(Puzzle).filter(Puzzle.id == puzzle_id).first()
    if not puzzle:
        raise HTTPException(status_code=404, detail="Puzzle non trouvé")

    return [format_assembly(a) for a in sorted(puzzle.assemblies, key=lambda x: x.run_number, reverse=True)]


@router.get("/api/assemblies/{assembly_id}", response_model=AssemblyDetailRead)
def get_assembly(assembly_id: str, db: Session = Depends(get_db)):
    assembly = db.query(PuzzleAssembly).filter(PuzzleAssembly.id == assembly_id).first()
    if not assembly:
        raise HTTPException(status_code=404, detail="Réalisation non trouvée")
    return format_assembly(assembly)


@router.post("/api/assemblies/{assembly_id}/timer/start", response_model=AssemblyDetailRead)
def start_assembly_timer(assembly_id: str, db: Session = Depends(get_db)):
    """Démarre ou reprend le chronomètre persisté en base de données."""
    assembly = db.query(PuzzleAssembly).filter(PuzzleAssembly.id == assembly_id).first()
    if not assembly:
        raise HTTPException(status_code=404, detail="Réalisation non trouvée")
    if assembly.status != "in_progress":
        raise HTTPException(status_code=400, detail="Impossible de démarrer le chronomètre sur une réalisation terminée ou abandonnée")

    now = datetime.utcnow()
    # Idempotent : si déjà en cours, ne pas écraser timer_started_at
    if assembly.timer_started_at is None:
        assembly.timer_started_at = now
        assembly.updated_at = now
        assembly.puzzle.updated_at = now
        db.commit()
        db.refresh(assembly)

    return format_assembly(assembly, now)


@router.post("/api/assemblies/{assembly_id}/timer/pause", response_model=AssemblyDetailRead)
def pause_assembly_timer(assembly_id: str, db: Session = Depends(get_db)):
    """Met en pause le chronomètre et cumule le temps écoulé en base de données."""
    assembly = db.query(PuzzleAssembly).filter(PuzzleAssembly.id == assembly_id).first()
    if not assembly:
        raise HTTPException(status_code=404, detail="Réalisation non trouvée")

    now = datetime.utcnow()
    if assembly.timer_started_at is not None:
        assembly.timer_accumulated_seconds = compute_live_unsaved_seconds(assembly, now)
        assembly.timer_started_at = None
        assembly.updated_at = now
        assembly.puzzle.updated_at = now
        db.commit()
        db.refresh(assembly)

    return format_assembly(assembly, now)


@router.post("/api/assemblies/{assembly_id}/timer/reset", response_model=AssemblyDetailRead)
def reset_assembly_timer(assembly_id: str, db: Session = Depends(get_db)):
    """Réinitialise le chronomètre en attente à zéro (sans supprimer les sessions déjà enregistrées)."""
    assembly = db.query(PuzzleAssembly).filter(PuzzleAssembly.id == assembly_id).first()
    if not assembly:
        raise HTTPException(status_code=404, detail="Réalisation non trouvée")

    now = datetime.utcnow()
    assembly.timer_accumulated_seconds = 0
    assembly.timer_started_at = None
    assembly.updated_at = now
    assembly.puzzle.updated_at = now
    db.commit()
    db.refresh(assembly)
    return format_assembly(assembly, now)


@router.post("/api/assemblies/{assembly_id}/timer/finish", response_model=AssemblyDetailRead)
def finish_assembly_timer(
    assembly_id: str,
    payload: Optional[AssemblyFinishRequest] = None,
    db: Session = Depends(get_db),
):
    """Enregistre la session en attente du chronomètre et clôture la réalisation."""
    assembly = db.query(PuzzleAssembly).filter(PuzzleAssembly.id == assembly_id).first()
    if not assembly:
        raise HTTPException(status_code=404, detail="Réalisation non trouvée")

    now = datetime.utcnow()
    notes = payload.notes.strip() if payload and payload.notes else None

    finalize_assembly_timer(assembly, db, now, notes=notes)

    if notes is not None:
        assembly.notes = notes
    assembly.status = "completed"
    assembly.completed_at = now
    assembly.updated_at = now

    sync_puzzle_status_from_assemblies(assembly.puzzle, now)

    db.commit()
    db.refresh(assembly)
    return format_assembly(assembly, now)


@router.put("/api/assemblies/{assembly_id}", response_model=AssemblyDetailRead)
def update_assembly(assembly_id: str, payload: AssemblyUpdate, db: Session = Depends(get_db)):
    assembly = db.query(PuzzleAssembly).filter(PuzzleAssembly.id == assembly_id).first()
    if not assembly:
        raise HTTPException(status_code=404, detail="Réalisation non trouvée")

    now = datetime.utcnow()

    if payload.notes is not None:
        assembly.notes = payload.notes

    if payload.completed_at is not None and payload.status is None:
        assembly.completed_at = _ensure_naive_utc(payload.completed_at)

    if payload.status is not None:
        assembly.status = payload.status
        if payload.status == "completed":
            finalize_assembly_timer(assembly, db, now)
            assembly.completed_at = _ensure_naive_utc(payload.completed_at) or now
            sync_puzzle_status_from_assemblies(assembly.puzzle, now)
        elif payload.status == "in_progress":
            assembly.completed_at = None
            assembly.puzzle.status = "in_progress"
            assembly.puzzle.updated_at = now
        elif payload.status == "abandoned":
            finalize_assembly_timer(assembly, db, now)
            assembly.completed_at = None
            sync_puzzle_status_from_assemblies(assembly.puzzle, now)

    assembly.updated_at = now
    db.commit()
    db.refresh(assembly)
    return format_assembly(assembly, now)


@router.delete("/api/assemblies/{assembly_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_assembly(assembly_id: str, db: Session = Depends(get_db)):
    assembly = db.query(PuzzleAssembly).filter(PuzzleAssembly.id == assembly_id).first()
    if not assembly:
        raise HTTPException(status_code=404, detail="Réalisation non trouvée")

    puzzle = assembly.puzzle
    db.delete(assembly)
    db.flush()
    if puzzle:
        db.refresh(puzzle)
        sync_puzzle_status_from_assemblies(puzzle)
    db.commit()
    return None
