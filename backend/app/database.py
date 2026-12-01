from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import declarative_base, sessionmaker
from app.config import DATABASE_URL, ensure_directories

ensure_directories()

engine = create_engine(
    DATABASE_URL,
    connect_args={"check_same_thread": False},
)

# Activer WAL (Write-Ahead Logging) et le support des clés étrangères
@event.listens_for(engine, "connect")
def set_sqlite_pragma(dbapi_connection, connection_record):
    cursor = dbapi_connection.cursor()
    cursor.execute("PRAGMA journal_mode = WAL;")
    cursor.execute("PRAGMA foreign_keys = ON;")
    cursor.close()

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

Base = declarative_base()


def run_migrations():
    """Ajoute les colonnes manquantes sur une base SQLite existante sans perte de données."""
    with engine.begin() as conn:
        cols = {
            row[1]
            for row in conn.execute(text("PRAGMA table_info(puzzle_assemblies)")).fetchall()
        }
        if cols:
            if "timer_accumulated_seconds" not in cols:
                conn.execute(
                    text("ALTER TABLE puzzle_assemblies ADD COLUMN timer_accumulated_seconds INTEGER NOT NULL DEFAULT 0")
                )
            if "timer_started_at" not in cols:
                conn.execute(
                    text("ALTER TABLE puzzle_assemblies ADD COLUMN timer_started_at DATETIME")
                )


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
