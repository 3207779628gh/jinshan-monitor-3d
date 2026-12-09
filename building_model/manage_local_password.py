"""在服务器本机为已有账号设置临时密码，或在空用户库中建立首个管理员。"""
import argparse
import getpass
import json
import time
from pathlib import Path

import auth


@auth.serialized_account_update
def set_local_password(username, password, *, first_admin=False, migrate_sso_admins=False):
    problem = auth.password_problem(password)
    if problem:
        raise ValueError(problem)
    if len(password.encode('utf-8')) > 318:
        raise ValueError('密码超过登录表单允许的长度')
    db = auth.load_users(force=True)
    users = db['users']
    if migrate_sso_admins:
        config = Path(auth.CONFIG_DIR) / 'sso.json'
        if config.exists():
            names = json.loads(config.read_text(encoding='utf-8-sig')).get('admins') or []
            if not isinstance(names, list):
                raise ValueError('原管理员名单格式有误，请核对 sso.json')
            for user in users:
                if user.get('username') in names:
                    user['role'] = 'admin'
    row = next((u for u in users if u['username'] == username), None)
    now = time.strftime('%Y-%m-%d %H:%M:%S')
    if row is None:
        if users or not first_admin or not auth.valid_username(username):
            raise ValueError('请指定一个已有账号。仅空用户库可使用 --first-admin 建立管理员')
        row = dict(username=username, display=username, role='admin', disabled=False,
                   scopes={'floors': []}, perms={}, created_at=now, last_login=None)
        users.append(row)
    if row.get('disabled'):
        raise ValueError('所选账号已停用')
    salt, digest = auth.hash_password(password)
    row.update(salt=salt, hash=digest, must_change_password=True, updated_at=now)
    auth.save_users(db)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('username', help='本系统用户名')
    parser.add_argument('--first-admin', action='store_true', help='空用户库首次启用')
    parser.add_argument('--migrate-sso-admins', action='store_true',
                        help='切换身份源时一次性保留已有用户的原管理员身份')
    args = parser.parse_args()
    first = getpass.getpass('临时密码（输入时隐藏）: ')
    if first != getpass.getpass('再次输入: '):
        parser.exit(1, '两次输入的密码不同\n')
    try:
        set_local_password(args.username, first, first_admin=args.first_admin,
                           migrate_sso_admins=args.migrate_sso_admins)
    except (ValueError, OSError, RuntimeError) as exc:
        parser.exit(1, str(exc) + '\n')
    print('临时密码已设置，用户须在首次登录时修改。')


if __name__ == '__main__':
    main()
