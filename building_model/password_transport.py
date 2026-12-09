"""本系统登录表单的密码传输和失败限流。每个服务进程持有自己的表单密钥。"""
import base64
import binascii
import threading
import time

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa


_key = rsa.generate_private_key(public_exponent=65537, key_size=3072)
_oaep = padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None)
_public_pem = _key.public_key().public_bytes(
    serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
).decode('ascii')

_failures = {}
_lock = threading.Lock()
_window = 300
_limit = 8


class InvalidPasswordForm(ValueError):
    """表单内容不完整，或使用了服务重启前的公钥。"""


def public_key_pem():
    return _public_pem


def read_password(body, name):
    if not isinstance(body, dict) or name in body:
        raise InvalidPasswordForm
    encoded = body.get(name + '_enc')
    if not isinstance(encoded, str) or len(encoded) != 512:
        raise InvalidPasswordForm
    try:
        ciphertext = base64.b64decode(encoded, validate=True)
        return _key.decrypt(ciphertext, _oaep).decode('utf-8')
    except (ValueError, binascii.Error) as exc:
        raise InvalidPasswordForm from exc


def retry_after(ip):
    now = time.monotonic()
    with _lock:
        hits = [t for t in _failures.get(ip, ()) if now - t < _window]
        if hits:
            _failures[ip] = hits
        else:
            _failures.pop(ip, None)
        if len(hits) >= _limit:
            return int(_window - (now - hits[0])) + 1
        return 0


def record_failure(ip):
    with _lock:
        _failures.setdefault(ip, []).append(time.monotonic())


def clear_failures(ip):
    with _lock:
        _failures.pop(ip, None)
