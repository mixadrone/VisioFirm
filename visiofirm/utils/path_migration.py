"""Rebase stored image/video paths onto the current runtime environment.

Projects can be opened both natively on Windows (paths like ``C:\\Users\\...``)
and inside Docker (paths like ``/root/.cache/visiofirm_cache/...``) since both
share the same data folder. The ``absolute_path`` columns store whichever form
was current at upload time, so on the other platform the files cannot be found
(and ``os.path.basename`` on Linux does not split Windows backslashes).

At startup every stored path that does not exist is rewritten to the matching
file inside the project folder, if such a file is present.
"""
import logging
import os
import re
import sqlite3
from contextlib import closing

logger = logging.getLogger(__name__)

_SEP_RE = re.compile(r'[\\/]')
# Subfolders of a project where media files may live, in lookup order.
_MEDIA_SUBDIRS = ('images', 'videos', '')


def portable_basename(path: str) -> str:
    """Return the file name of a path written with either Windows or POSIX separators."""
    return _SEP_RE.split(path)[-1]


def _rebase(stored: str, project_dir: str) -> str | None:
    """Return the local path for ``stored`` or None if it is fine / not resolvable."""
    # Video frames are stored as virtual paths: "<video_path>#<frame>".
    base, sep, frame = stored.partition('#')
    if os.path.exists(base):
        return None
    name = portable_basename(base)
    for sub in _MEDIA_SUBDIRS:
        candidate = os.path.join(project_dir, sub, name) if sub else os.path.join(project_dir, name)
        if os.path.isfile(candidate):
            return candidate + sep + frame
    return None


def _table_exists(conn, table: str) -> bool:
    return conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone() is not None


def rebase_project_paths(project_dir: str) -> int:
    """Rewrite unresolvable paths of one project. Returns the number of updated rows."""
    db_path = os.path.join(project_dir, 'config.db')
    if not os.path.isfile(db_path):
        return 0
    updated = 0
    with closing(sqlite3.connect(db_path)) as conn, conn:
        for table, key in (('Images', 'image_id'), ('Videos', 'video_id')):
            if not _table_exists(conn, table):
                continue
            rows = conn.execute(f'SELECT {key}, absolute_path FROM {table}').fetchall()
            for row_id, stored in rows:
                if not stored:
                    continue
                new_path = _rebase(stored, project_dir)
                if new_path is None or new_path == stored:
                    continue
                try:
                    conn.execute(f'UPDATE {table} SET absolute_path = ? WHERE {key} = ?', (new_path, row_id))
                    updated += 1
                except sqlite3.IntegrityError:
                    logger.warning('Path collision in %s/%s for %s -> %s', project_dir, table, stored, new_path)
    return updated


def rebase_all_project_paths(projects_folder: str) -> None:
    """Rebase paths for every project folder under ``projects_folder``."""
    if not os.path.isdir(projects_folder):
        return
    for entry in os.scandir(projects_folder):
        if not entry.is_dir():
            continue
        try:
            n = rebase_project_paths(entry.path)
            if n:
                logger.info("Rebased %d media paths in project '%s'", n, entry.name)
                print(f"[VisioFirm] Rebased {n} media paths in project '{entry.name}'")
        except Exception as exc:
            logger.warning("Could not rebase paths in project '%s': %s", entry.name, exc)
