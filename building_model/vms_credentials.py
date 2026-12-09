# -*- coding: utf-8 -*-
"""Local-only credential loader for the VIID platform.

Credentials may be supplied through paired environment variables for automation.
Otherwise they are read from the user's Windows SecretManagement vault and never
written to source files, logs, or command lines.
"""
import os
import subprocess


DEFAULT_SECRET_NAME = 'google-passwords.10-209-39-201.01'


def get_viid_credentials():
    env_user = os.environ.get('VMS_VIID_USERNAME', '')
    env_password = os.environ.get('VMS_VIID_PASSWORD', '')
    if env_user and env_password:
        return env_user, env_password
    if env_user or env_password:
        raise RuntimeError('VMS_VIID_USERNAME and VMS_VIID_PASSWORD must be set together')

    secret_name = os.environ.get('VMS_VIID_SECRET_NAME', DEFAULT_SECRET_NAME)
    safe_name = secret_name.replace("'", "''")
    script = (
        "$ErrorActionPreference='Stop'; "
        f"$credential=Get-Secret -Name '{safe_name}' -Vault 'CodexAutoSecrets'; "
        "if ($credential -isnot [System.Management.Automation.PSCredential]) { "
        "throw 'VMS credential must be a PSCredential' }; "
        "$password=$credential.GetNetworkCredential().Password; "
        "[Console]::Out.Write($credential.UserName); "
        "[Console]::Out.Write([char]0); "
        "[Console]::Out.Write($password)"
    )
    result = subprocess.run(
        ['powershell', '-NoProfile', '-NonInteractive', '-Command', script],
        capture_output=True,
        text=True,
        encoding='utf-8',
        # PowerShell 的**报错**是按系统 ANSI 码页输出的(中文 Windows 上是 GBK),
        # 拿 utf-8 去解会在 subprocess 的读取线程里抛 UnicodeDecodeError ——
        # 那是后台线程, 异常打成一段 traceback 但拦不住, 于是真正的原因
        # (保险库里没有这条凭据)被淹在噪音里。2026-09-19 在服务器上实测到。
        errors='replace',
        timeout=10,
    )
    if result.returncode or '\0' not in result.stdout:
        raise RuntimeError(f'Unable to load VMS credential {secret_name!r} from the local vault')
    return result.stdout.split('\0', 1)
