import io
import os
import sys
import tempfile
import time
import zipfile

# Isoler la base de données et les uploads dans un dossier temporaire
_tmp_dir = tempfile.mkdtemp(prefix="puzzledex_test_")
os.environ["DATA_DIR"] = _tmp_dir

# Assurer l'accès au module app
sys.path.insert(0, os.path.abspath(os.path.dirname(__file__)))

from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def test_full_workflow():
    print("1. Test Health Check...")
    r = client.get("/api/health")
    assert r.status_code == 200, f"Health check failed: {r.text}"
    assert r.json()["status"] == "ok"
    print("   -> OK")

    print("2. Test Création d'un puzzle avec tags dupliqués...")
    payload = {
        "title": "La Nuit Étoilée (Test)",
        "brand": "Eurographics",
        "piece_count": 1000,
        "status": "in_progress",
        "dimensions": "48 x 68 cm",
        "difficulty": 4,
        "rating": 5,
        "notes": "Magnifique puzzle de test",
        "tags": ["Art", "Van Gogh", "Art", " Van Gogh "],
    }
    r = client.post("/api/puzzles", json=payload)
    assert r.status_code == 201, f"Création échouée: {r.text}"
    puzzle = r.json()
    puzzle_id = puzzle["id"]
    assert len(puzzle["tags"]) == 2, f"Les tags devraient être dédupliqués: {puzzle['tags']}"
    print(f"   -> Puzzle créé : {puzzle_id} (Statut: {puzzle['status']})")

    print("3. Test Chronomètre persisté en DB (multi-appareils)...")
    r = client.get(f"/api/puzzles/{puzzle_id}")
    assert r.status_code == 200
    detail = r.json()
    assert len(detail["assemblies"]) == 1
    assembly_1 = detail["assemblies"][0]
    assert assembly_1["run_number"] == 1
    assert assembly_1["timer_is_running"] is False

    # Démarrage chrono (Device A)
    r = client.post(f"/api/assemblies/{assembly_1['id']}/timer/start")
    assert r.status_code == 200
    assert r.json()["timer_is_running"] is True
    assert r.json()["timer_started_at"] is not None

    time.sleep(1.1)

    # Lecture depuis un autre appareil (Device B)
    r = client.get(f"/api/puzzles/{puzzle_id}")
    assert r.status_code == 200
    detail_b = r.json()
    assert detail_b["active_timer_is_running"] is True
    assert detail_b["active_timer_live_unsaved_seconds"] >= 1

    # Pause chrono
    r = client.post(f"/api/assemblies/{assembly_1['id']}/timer/pause")
    assert r.status_code == 200
    paused = r.json()
    assert paused["timer_is_running"] is False
    assert paused["timer_accumulated_seconds"] >= 1

    # Reset chrono
    r = client.post(f"/api/assemblies/{assembly_1['id']}/timer/reset")
    assert r.status_code == 200
    assert r.json()["timer_accumulated_seconds"] == 0
    assert r.json()["timer_is_running"] is False
    print("   -> Sync chrono multi-appareils OK")

    print("4. Test Ajout d'une session de chronométrage (3600s) + clôture via timer/finish...")
    r = client.post(f"/api/assemblies/{assembly_1['id']}/sessions", json={
        "started_at": "2026-10-11T10:00:00Z",
        "ended_at": "2026-10-11T11:00:00Z",
        "duration_seconds": 3600,
        "notes": "Tri des bordures",
    })
    assert r.status_code == 201

    # Clôture via timer/finish (ne doit PAS doubler les 3600s déjà enregistrés)
    r = client.post(f"/api/assemblies/{assembly_1['id']}/timer/finish", json={"notes": "Premier run fini !"})
    assert r.status_code == 200
    finished = r.json()
    assert finished["status"] == "completed"
    assert finished["total_duration_seconds"] == 3600, f"Doublon détecté: {finished['total_duration_seconds']}"

    r = client.get(f"/api/puzzles/{puzzle_id}")
    detail = r.json()
    assert detail["status"] == "completed"
    assert detail["times_completed"] == 1
    assert detail["best_time_seconds"] == 3600
    print("   -> Clôture sans doublon OK")

    print("5. Test Temps manuel sur réalisation terminée (ne doit pas la rouvrir)...")
    r = client.post(f"/api/puzzles/{puzzle_id}/manual-time", json={
        "duration_seconds": 300,
        "completed": False,
        "assembly_id": assembly_1["id"],
        "notes": "Oubli 5 min",
    })
    assert r.status_code == 201
    assert r.json()["status"] == "completed"
    assert r.json()["total_duration_seconds"] == 3900
    print("   -> Préservation du statut completed OK")

    print("6. Test 'Recommencer ce puzzle' & Run #2...")
    r = client.post(f"/api/puzzles/{puzzle_id}/assemblies", json={"notes": "Deuxième tentative"})
    assert r.status_code == 201
    assembly_2 = r.json()
    assert assembly_2["run_number"] == 2

    r = client.post(f"/api/assemblies/{assembly_2['id']}/sessions", json={
        "started_at": "2026-10-11T14:00:00Z",
        "duration_seconds": 2700,
        "notes": "Gain de temps sur le ciel",
    })
    assert r.status_code == 201

    r = client.put(f"/api/assemblies/{assembly_2['id']}", json={"status": "completed"})
    assert r.status_code == 200

    r = client.get(f"/api/puzzles/{puzzle_id}")
    detail = r.json()
    assert detail["times_completed"] == 2
    assert detail["best_time_seconds"] == 2700
    print("   -> Record battu OK")

    print("7. Test Statistiques (exclusion des runs 0s & tranche > 1000 pcs)...")
    # Créer un puzzle 1200 pcs terminé sans temps
    r = client.post("/api/puzzles", json={
        "title": "Grand Puzzle 1200",
        "brand": "Ravensburger",
        "piece_count": 1200,
        "status": "in_progress",
        "tags": ["Art"],
    })
    assert r.status_code == 201
    p2_id = r.json()["id"]
    p2_detail = client.get(f"/api/puzzles/{p2_id}").json()
    client.put(f"/api/assemblies/{p2_detail['assemblies'][0]['id']}", json={"status": "completed"})

    stats = client.get("/api/stats").json()
    tier_names = [t["tier"] for t in stats["piece_count_distribution"]]
    assert "> 1 000 pcs" in tier_names
    # Vitesse globale doit être basée uniquement sur les 2000 pcs chronométrés (3900+2700=6600s = 110 min -> 18.18 pcs/min)
    assert abs(stats["average_pieces_per_minute"] - 18.18) < 0.05, f"Allure inattendue: {stats['average_pieces_per_minute']}"
    print("   -> Stats OK")

    print("8. Test Export / Import JSON & Archive ZIP (avec tags partagés & Zip Slip)...")
    r_zip = client.get("/api/backup/archive")
    assert r_zip.status_code == 200
    zip_bytes = r_zip.content

    # Supprimer les puzzles et restaurer l'archive
    assert client.delete(f"/api/puzzles/{puzzle_id}").status_code == 204
    assert client.delete(f"/api/puzzles/{p2_id}").status_code == 204
    assert len(client.get("/api/puzzles").json()) == 0

    r_restore = client.post(
        "/api/backup/import/archive",
        files={"file": ("backup.zip", zip_bytes, "application/zip")},
    )
    assert r_restore.status_code == 200, f"Restauration échouée: {r_restore.text}"
    restored = client.get("/api/puzzles").json()
    assert len(restored) == 2

    # Test Zip Slip rejeté
    evil_buf = io.BytesIO()
    with zipfile.ZipFile(evil_buf, "w") as z:
        z.writestr("puzzledex_export.json", '{"puzzles": []}')
        z.writestr("uploads/../../evil.txt", "pwned")
    r_evil = client.post(
        "/api/backup/import/archive",
        files={"file": ("evil.zip", evil_buf.getvalue(), "application/zip")},
    )
    assert r_evil.status_code == 400
    print("   -> Backup, Restore & Zip Slip protection OK")

    print("\n[SUCCES] TOUS LES TESTS SONT PASSES AVEC SUCCES !")


if __name__ == "__main__":
    test_full_workflow()
