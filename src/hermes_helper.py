# SPDX-License-Identifier: AGPL-3.0-or-later
"""Escribe títulos y fijadas con la librería de Hermes, nunca con SQL directo.

Uso: hermes_helper.py <carpeta hermes-agent> <HERMES_HOME>
Lee una petición JSON por línea y contesta otra. Termina cuando se cierra la entrada.
"""
import json
import sys
import warnings
from pathlib import Path

warnings.simplefilter("ignore")
sys.path.insert(0, sys.argv[1])
# Solo este módulo escribe en la salida real: cualquier print de Hermes va a stderr.
out, sys.stdout = sys.stdout, sys.stderr
out.reconfigure(encoding="utf-8", newline="\n")
sys.stdin.reconfigure(encoding="utf-8")


def send(message):
    out.write(json.dumps(message, ensure_ascii=False) + "\n")
    out.flush()


def main():
    from persistence.conversation.sessions import SessionQuery, SessionWindow, TitleConflict
    from persistence.core.errors import TransientStoreError
    from persistence_assembly import open_persistence, profile_scope

    def handle(sessions, request):
        op = request["op"]
        if op == "rename":
            if not sessions.set_title(request["session"], request["title"]):
                raise LookupError
            return None
        if op == "pin":
            if not sessions.set_pinned(request["session"], request["pinned"]):
                raise LookupError
            return None
        if op == "pins":
            known = {}
            for session_id in request["ids"]:
                row = sessions.get(session_id)
                known[session_id] = None if row is None else bool(row.pinned)
            listed = sessions.list_sessions(
                SessionQuery(include_pinned=True), SessionWindow(limit=1), compact_rows=True, include_preview=False
            )
            pinned = [
                {
                    "id": str(entry.session.session_id),
                    "title": entry.session.title or "Sin título",
                    "updatedAt": int((entry.last_active or entry.session.started_at) * 1000),
                    "messageCount": int(entry.session.message_count or 0),
                }
                for entry in listed
                if entry.session.pinned
            ]
            return {"known": known, "pinned": pinned}
        raise ValueError("operación desconocida")

    with open_persistence(profile_scope(home=Path(sys.argv[2])), eager=True) as store:
        send({"ready": True})
        for line in sys.stdin:
            if not line.strip():
                continue
            request = json.loads(line)
            try:
                send({"id": request["id"], "ok": True, "result": handle(store.sessions, request)})
            except TitleConflict:
                error = "Ya hay otra sesión de Hermes con ese nombre"
            except LookupError:
                error = "Hermes no encontró esta sesión"
            except TransientStoreError:
                error = "Hermes está ocupado; inténtalo de nuevo"
            except Exception as problem:  # noqa: BLE001 - toda falla debe llegar al panel
                error = f"Hermes no guardó el cambio: {problem}"
            else:
                continue
            send({"id": request["id"], "ok": False, "error": error})


if __name__ == "__main__":
    main()
