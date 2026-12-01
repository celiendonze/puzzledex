import json
import zipfile
import io
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File
from fastapi.responses import Response, StreamingResponse
from sqlalchemy.orm import Session

from app.database import get_db
from app.config import DATABASE_PATH, UPLOADS_DIR, DATA_DIR
from app.utils.exporter import (
    export_to_dict,
    import_from_dict,
    create_full_zip_archive,
    create_sqlite_backup_bytes,
)

router = APIRouter(prefix="/api/backup", tags=["Sauvegarde & Export"])


@router.get("/json")
def export_json(db: Session = Depends(get_db)):
    """Exporte l'ensemble des données au format JSON structuré."""
    data = export_to_dict(db)
    content = json.dumps(data, ensure_ascii=False, indent=2)
    return Response(
        content=content,
        media_type="application/json",
        headers={"Content-Disposition": 'attachment; filename="puzzledex_export.json"'},
    )


@router.get("/db")
def export_sqlite_db():
    """Télécharge une copie cohérente de la base de données SQLite (incluant les transactions WAL)."""
    if not DATABASE_PATH.exists():
        raise HTTPException(status_code=404, detail="Fichier de base de données introuvable")
    db_bytes = create_sqlite_backup_bytes()
    return Response(
        content=db_bytes,
        media_type="application/x-sqlite3",
        headers={"Content-Disposition": 'attachment; filename="puzzledex.db"'},
    )


@router.get("/archive")
def export_full_archive(db: Session = Depends(get_db)):
    """Télécharge une archive ZIP complète (base SQLite + JSON + photos)."""
    zip_buffer = create_full_zip_archive(db)
    return StreamingResponse(
        zip_buffer,
        media_type="application/zip",
        headers={"Content-Disposition": 'attachment; filename="puzzledex_sauvegarde_complete.zip"'},
    )


@router.post("/import/json")
async def import_json(file: UploadFile = File(...), db: Session = Depends(get_db)):
    """Importe les données depuis un fichier JSON."""
    if not (file.filename or "").lower().endswith(".json"):
        raise HTTPException(status_code=400, detail="Le fichier doit être un fichier .json")

    content = await file.read()
    try:
        data = json.loads(content.decode("utf-8"))
        import_from_dict(db, data)
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Erreur d'import JSON : {str(e)}")

    return {"message": "Données importées avec succès"}


@router.post("/import/archive")
async def import_archive(file: UploadFile = File(...), db: Session = Depends(get_db)):
    """Restaure une archive ZIP (synchronise les données et extrait les images de façon sécurisée)."""
    if not (file.filename or "").lower().endswith(".zip"):
        raise HTTPException(status_code=400, detail="Le fichier doit être une archive .zip")

    content = await file.read()
    uploads_resolved = UPLOADS_DIR.resolve()
    try:
        with zipfile.ZipFile(io.BytesIO(content), "r") as z:
            names = z.namelist()
            if "puzzledex_export.json" not in names:
                raise HTTPException(
                    status_code=400,
                    detail="Archive invalide : fichier puzzledex_export.json manquant.",
                )

            # 1. Restaurer les données JSON (y compris les métadonnées d'images)
            json_bytes = z.read("puzzledex_export.json")
            data = json.loads(json_bytes.decode("utf-8"))
            import_from_dict(db, data)

            # 2. Extraire les uploads de manière sécurisée (protection Zip Slip & dossiers)
            for info in z.infolist():
                if info.is_dir():
                    continue
                if not info.filename.startswith("uploads/"):
                    continue
                target_path = (DATA_DIR / info.filename).resolve()
                if not target_path.is_relative_to(uploads_resolved):
                    raise ValueError(f"Chemin interdit dans l'archive : {info.filename}")
                target_path.parent.mkdir(parents=True, exist_ok=True)
                with open(target_path, "wb") as f:
                    f.write(z.read(info.filename))

    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Erreur lors de la restauration de l'archive : {str(e)}")

    return {"message": "Archive restaurée avec succès"}
