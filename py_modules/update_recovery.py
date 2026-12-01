import json
import os
import shutil
import time
import uuid


def rollback_update_files(
    plugin_dir,
    update_files,
    backup_paths,
    installed_count,
    backup_root,
    runtime_dir,
    logger,
):
    """Restore files changed by an interrupted update.

    If any restore fails, move the complete backup directory out of the
    TemporaryDirectory that owns it. This keeps the original files available
    for manual recovery instead of deleting them during temporary cleanup.
    """
    rollback_failures = []

    for index in range(installed_count, -1, -1):
        if index >= len(update_files):
            continue

        relative_parts = update_files[index][0]
        relative_path = "/".join(relative_parts)
        destination = os.path.join(plugin_dir, *relative_parts)
        backup_path = backup_paths[index]

        try:
            if backup_path is None:
                if os.path.lexists(destination):
                    os.remove(destination)
            else:
                with open(backup_path, "rb") as source, open(destination, "wb") as target:
                    shutil.copyfileobj(source, target)
        except Exception as rollback_error:
            rollback_failures.append(relative_path)
            logger.exception(f"Failed to restore {relative_path}: {rollback_error}")

    if not rollback_failures:
        return [], None, None

    manifest = {
        "format_version": 1,
        "description": "DeckSP automatic rollback was incomplete. Numbered files are backups.",
        "files": [
            {
                "path": "/".join(relative_parts),
                "backup_file": os.path.basename(backup_path) if backup_path else None,
                "restore_failed": "/".join(relative_parts) in rollback_failures,
            }
            for (relative_parts, _), backup_path in zip(update_files, backup_paths)
        ],
    }
    try:
        with open(os.path.join(backup_root, "manifest.json"), "w", encoding="utf-8") as manifest_file:
            json.dump(manifest, manifest_file, ensure_ascii=False, indent=2)
            manifest_file.write("\n")
    except Exception:
        logger.exception("Could not write the updater recovery manifest")

    recovery_dir = os.path.join(
        runtime_dir,
        f".DeckSP-rollback-recovery-{time.strftime('%Y%m%d-%H%M%S')}-{os.getpid()}-{uuid.uuid4().hex[:8]}",
    )
    try:
        # backup_root and recovery_dir are on the same runtime filesystem.
        # Renaming the directory preserves all backup bytes without copying them.
        os.replace(backup_root, recovery_dir)
    except Exception as preserve_error:
        logger.exception("Could not preserve DeckSP rollback backups")
        return rollback_failures, None, str(preserve_error)

    logger.critical(
        "DeckSP rollback was incomplete. Original files were preserved at "
        f"{recovery_dir}. Consult manifest.json before attempting manual recovery."
    )
    return rollback_failures, recovery_dir, None
