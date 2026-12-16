"""Run one isolated Administration welcome-email test to the controlled Gmail inbox."""
from __future__ import annotations

import json
import os
import secrets
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE = [
    "docker", "compose", "--project-name", "metrologia-qa",
    "--env-file", "Frontend/.env",
    "-f", "docker-compose.yml", "-f", "tests/compose.qa.yml",
]
MAIL = [*BASE, "-f", "tests/compose.qa-mail.yml"]


def run(args: list[str], *, env: dict[str, str] | None = None, input_text: str | None = None, timeout: int = 120) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        args, cwd=ROOT, env=env, input=input_text, text=True,
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout, check=False,
    )


def check_preconditions() -> None:
    # Do not enable outbound SMTP while unrelated mail is waiting in QA.
    for state, command in (
        ("wait", ["docker", "exec", "metrologia_redis", "redis-cli", "--raw", "LLEN", "bull:email_queue_jobs:wait"]),
        ("active", ["docker", "exec", "metrologia_redis", "redis-cli", "--raw", "LLEN", "bull:email_queue_jobs:active"]),
        ("delayed", ["docker", "exec", "metrologia_redis", "redis-cli", "--raw", "ZCARD", "bull:email_queue_jobs:delayed"]),
    ):
        result = run(command)
        if result.returncode or result.stdout.strip() != "0":
            raise RuntimeError(f"Cola de correo QA no está vacía ({state}); se cancela el envío.")

    query = (
        'const {PrismaClient}=require("./node_modules/@prisma/client");'
        'const p=new PrismaClient();'
        'p.correo_envios.count({where:{ESTADO:{in:["PENDIENTE","EN_PROCESO","RESULTADO_INCIERTO"]}}})'
        '.then(n=>console.log(n)).finally(()=>p.$disconnect())'
    )
    result = run(["docker", "exec", "metrologia_backend", "node", "-e", query])
    if result.returncode or result.stdout.strip() != "0":
        raise RuntimeError("Hay envíos persistidos activos en QA; se cancela la habilitación SMTP.")


def main() -> int:
    marker = f"QA-ADM-20261210-{secrets.token_hex(4).upper()}"
    env = os.environ.copy()
    env.update({
        "QA_IMAP_SUBJECT_CONTAINS": "Bienvenido al Sistema de Metrología USC",
    })
    env.pop("QA_IMAP_TO_CONTAINS", None)
    result_code = 1
    try:
        check_preconditions()

        # Only the QA email worker receives SMTP credentials, only for this test.
        start = run([*MAIL, "up", "-d", "--no-deps", "--force-recreate", "worker_datos"], env=env)
        if start.returncode:
            raise RuntimeError("No se pudo iniciar el worker QA con el buzón de aceptación.")

        create = run(
            ["docker", "exec", "-i", "metrologia_backend", "node", "/workspace/tests/qa_admin_mail_imap.cjs"],
            input_text=json.dumps({"marker": marker}), timeout=90,
        )
        if create.returncode:
            raise RuntimeError("El flujo de alta de usuario no confirmó el correo de aceptación.")
        test_result = json.loads(create.stdout.strip().splitlines()[-1])
        if test_result.get("mailState") != "ENVIADO":
            raise RuntimeError("El envío de bienvenida no alcanzó estado ENVIADO.")

        env["QA_IMAP_TO_CONTAINS"] = test_result["recipient"]
        check = run([*MAIL, "--profile", "mail-test", "run", "--build", "--rm", "--no-deps", "imap_mail_check"], env=env, timeout=150)
        if check.returncode or "IMAP_CHECK_OK message_found" not in check.stdout:
            raise RuntimeError("IMAP no confirmó el correo de alta en el alias controlado.")
        print(json.dumps({
            "case": test_result["case"],
            "api": "200",
            "delivery": test_result["mailState"],
            "imap": "message_found",
            "attachments": 0,
            "recipient": "controlled_gmail_alias",
        }))
        result_code = 0
    except Exception as error:  # sanitized: never print mail address, token, or SMTP details
        print(json.dumps({"case": "QA-ADM-MAIL-IMAP-01", "result": "failed", "reason": str(error)}), file=sys.stderr)
    finally:
        restore = run([*BASE, "up", "-d", "--no-deps", "--force-recreate", "worker_datos"], timeout=120)
        verify = run([
            "docker", "exec", "metrologia-qa-worker_datos-1", "node", "-e",
            'console.log(JSON.stringify({smtpDisabled:process.env.SMTP_HOST==="127.0.0.1"&&process.env.SMTP_PORT==="1",qaRecipientOnly:process.env.SMTP_USER==="qa-disabled@example.invalid",outlookDisabled:!process.env.OUTLOOK_USER&&!process.env.OUTLOOK_APP_PASSWORD}))',
        ])
        if restore.returncode or verify.returncode or '"smtpDisabled":true' not in verify.stdout:
            print("QA SMTP restoration verification failed.", file=sys.stderr)
            result_code = 2
    return result_code


if __name__ == "__main__":
    raise SystemExit(main())
