# -*- coding: utf-8 -*-
"""登录与权限：谁能看哪几栋楼、哪几层的监控。

用户 2026-09-06：「做一个登录页面，实现由管理员给下面看监控的人有权限分配的功能…
权限体现为有没有看某个楼栋监控楼层的权利」。

## 权限的最小单位 = 一个楼层

权限点用一个扁平的字符串 key 表示，管理页勾的就是它：

    B1:F1          1号楼 1F（地上楼层：<楼栋id>:<楼层id>）
    B8:B8_T6_2F    8号楼 2F
    D:B2           地下 B2
    OUTDOOR        室外点位（94 台，不属于任何楼栋）

楼栋级授权 = 把那栋楼的所有楼层 key 一起给出去，所以不需要单独的"楼栋权限"概念。
管理员 (`role=admin`) 恒等于全选，不落 key 列表 —— 新增楼层时管理员自动有权，
不用回去补勾。

## 强制在服务端，前端只是体验

前端隐藏按钮挡不住任何人（改一行 JS 就绕开了）。真正的闸门有三道，都在 serve_live：

  ① 没登录 → 页面重定向到 /login，接口 401
  ② 楼层产物文件（`*_plan_scene.json` 等）按 key 授权，无权 403
  ③ `/api/play?code=<国标码>` 先把国标码翻成楼层 key，无权 403

② 和 ③ 缺一不可：只挡 ② 的话，知道国标码就能直接调 /api/play 拿到 RTSP 地址。

## ⚠ 一个挡不住的口子，必须知道

回放画面走的是 imosPlayer 原生悬浮窗，它拿 `/api/viid_token` 的**平台级 token**
后**直连平台**取流，不经过 serve_live。所以：**已登录用户在浏览器控制台里自行调用
imosPlayer，可以播他没被授权的相机。** 这不是本模块能修的 —— 要真正堵住，
得让平台按账号下发受限 token（平台侧改造），或者把回放也代理化（imosPlayer 做不到）。

本模块能保证的是：**没登录的人什么都拿不到；登录用户在系统界面里只能看到、
只能点到自己被授权的楼层**；越权取流需要主动写代码绕，且服务端日志里看得见。
这个边界要如实写在验收说明里，不能说成"权限已完全隔离"。
"""
import os, json, hmac, hashlib, secrets, threading, time, re
import tempfile
from functools import wraps
from flask import session, request, jsonify, redirect

HERE = os.path.dirname(os.path.abspath(__file__))
INTERVIEW_MODE = os.environ.get('VMS_INTERVIEW', '1') != '0'
CONFIG_DIR = os.path.join(HERE, 'config', 'interview') if INTERVIEW_MODE else os.path.join(HERE, 'config')
USERS_PATH = os.path.join(CONFIG_DIR, 'users.json')
SECRET_PATH = os.path.join(CONFIG_DIR, 'secret.key')
# 场景数据的基准目录：campus_scene 里的 scene_source 是相对**这个目录**写的
# （前端 prototype-ui/app.js 就是从这里 fetch 的），反查磁盘路径必须用同一个基准。
PROTOTYPE_UI = os.path.join(HERE, 'research', 'campus-layered-overview', 'prototype-ui')
CAMPUS_SCENE = os.path.join(HERE, 'research', 'campus-layered-overview', 'data', 'campus_scene.json')
# 人工修正目录。2026-09-15 起相机点位可以由人手工新增（`cameras.added`），
# 那些相机**不在任何产物里**，判权时必须连这里一起扫 —— 否则新加的点位
# 画得出来、点下去必然 403「该点位不在你的授权范围内」。
EDITS_DIR = os.path.join(HERE, 'research', '_edits')

PBKDF2_ROUNDS = 240000
OUTDOOR_KEY = 'OUTDOOR'

_lock = threading.Lock()
_users_cache = {'mtime': 0, 'data': None}


_account_writes = threading.RLock()


def serialized_account_update(fn):
    @wraps(fn)
    def wrapped(*args, **kwargs):
        with _account_writes:
            return fn(*args, **kwargs)
    return wrapped


# ────────────────────────── 密码 ──────────────────────────

def hash_password(password, salt=None):
    salt = salt or secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac('sha256', password.encode('utf-8'),
                                 bytes.fromhex(salt), PBKDF2_ROUNDS)
    return salt, digest.hex()


def verify_password(password, salt, expected):
    if not salt or not expected:
        return False
    try:
        _, actual = hash_password(password, salt)
    except (ValueError, TypeError):
        return False
    # 定长比较，别用 == : 密码校验是少数几个真的会被计时攻击的地方
    return hmac.compare_digest(actual, expected or '')


def password_problem(password):
    """返回不合格的原因，合格返回 None。要求刻意定得低——这是园区内网的运维工具，
    密码策略太严只会让人写在便利贴上。"""
    if not isinstance(password, str) or len(password) < 8:
        return '密码至少 8 位'
    if password.isdigit():
        return '密码不能全是数字'
    return None


# ────────────────────────── 用户库 ──────────────────────────

def _ensure_config_dir():
    os.makedirs(CONFIG_DIR, exist_ok=True)


def _publish_once(path, contents):
    """先写好完整文件，再独占发布，避免同时启动的两个进程重设账号或密钥。"""
    _ensure_config_dir()
    with tempfile.NamedTemporaryFile(dir=CONFIG_DIR, delete=False) as output:
        temporary = output.name
        output.write(contents)
        output.flush()
        os.fsync(output.fileno())
    try:
        if os.name == 'nt':
            os.rename(temporary, path)    # Windows 上目标已存在时不会覆盖。
        else:
            os.link(temporary, path)
    except FileExistsError:
        pass
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def ensure_interview_admin():
    if not INTERVIEW_MODE or os.path.exists(USERS_PATH):
        return
    username = 'admin'
    salt, digest = hash_password(username)
    now = time.strftime('%Y-%m-%d %H:%M:%S')
    row = dict(username=username, display='面试演示', role='admin', disabled=False,
               salt=salt, hash=digest, must_change_password=False,
               scopes={'floors': []}, perms={}, created_at=now, updated_at=now, last_login=None)
    contents = json.dumps({'version': 1, 'users': [row]}, ensure_ascii=False, indent=2)
    _publish_once(USERS_PATH, contents.encode('utf-8'))


def secret_key():
    if not os.path.exists(SECRET_PATH):
        _publish_once(SECRET_PATH, secrets.token_hex(32).encode('ascii'))
    with open(SECRET_PATH, 'rb') as fh:
        raw = fh.read().strip()
    if len(raw) < 32:
        raise ValueError('会话密钥文件不完整，请从自己的备份恢复')
    return raw


def _blank_db():
    return {'version': 1, 'users': []}


def load_users(force=False):
    """读用户库。按 mtime 缓存：每个请求都要查权限，不能每次都读盘解析。"""
    _ensure_config_dir()
    if not os.path.exists(USERS_PATH):
        return _blank_db()
    mtime = os.stat(USERS_PATH).st_mtime_ns
    if not force and _users_cache['data'] is not None and _users_cache['mtime'] == mtime:
        return _users_cache['data']
    try:
        with open(USERS_PATH, encoding='utf-8') as fh:
            data = json.load(fh)
    except (ValueError, OSError) as exc:
        raise RuntimeError('用户库读取失败，请检查账号文件') from exc
    if not isinstance(data, dict) or not isinstance(data.get('users'), list):
        raise ValueError('用户库格式错误')
    if force:
        return data  # 写入者只修改独立副本，成功保存后再更新读取缓存。
    _users_cache['data'] = data
    _users_cache['mtime'] = mtime
    return data


def save_users(data):
    _ensure_config_dir()
    tmp = USERS_PATH + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as fh:
        json.dump(data, fh, ensure_ascii=False, indent=2)
    os.replace(tmp, USERS_PATH)      # 原子替换：写一半断电不会留下半个用户库
    try:
        os.chmod(USERS_PATH, 0o600)
    except OSError:
        pass
    _users_cache['data'] = data
    _users_cache['mtime'] = os.stat(USERS_PATH).st_mtime_ns


def find_user(username):
    if not username:
        return None
    for user in load_users().get('users', []):
        if user.get('username') == username:
            return user
    return None


# ────────────────────────── 权限范围目录 ──────────────────────────

_scope_cache = {'mtime': 0, 'catalog': None,
                'gb_index': None, 'file_index': None, 'edits_index': None}
# 人工新增相机的索引单独缓存，和上面那份分开失效 —— 理由见 _build_edits_overlay。
_edits_cache = {'mtime': -1, 'gb': None, 'counts': None}


def _floor_key(building_id, floor_id):
    return f'{building_id}:{floor_id}'


def _edits_scope(scene_source):
    """产物文件名 → 人工修正 scope。

    ★ 这是 `_shared/manual-edits.js` 的 `scopeFromSceneSource()` 的 Python 副本。
      两边必须同步 —— 算不出同一个 scope 的表现是：前端把新增相机存进
      `T4_1F.json`，判权这边却去找 `T4_1F_plan_scene.json`，于是那台相机
      画得出来、点了 403，而且两边都不报错。
        T4_1F_plan_scene.json          → T4_1F
        T6_3F_grafted_plan_scene.json  → T6_3F_grafted
        B5_P1_3F_scene.json            → B5_P1_3F
        D_B2_parking.json              → D_B2
    """
    if not scene_source:
        return None
    name = str(scene_source).replace('\\', '/').split('/')[-1]
    for suffix in ('_plan_scene.json', '_parking.json', '_scene.json', '.json'):
        if name.endswith(suffix):
            name = name[:-len(suffix)]
            break
    return re.sub(r'[^A-Za-z0-9_-]', '_', name)


def _edits_mtime():
    """`_edits/*.json` 的最新改动时间，用来让权限缓存失效。

    人手工加完一台相机、点保存，**必须当场就能播** —— 靠重启服务才生效是不可
    接受的。所以缓存键里除了 campus_scene 的 mtime，还要带上这个目录的。
    scandir 一次批量拿 stat，28 个文件实测 <1ms，放在判权路径上不心疼。
    """
    newest = 0.0
    try:
        with os.scandir(EDITS_DIR) as it:
            for entry in it:
                if not entry.name.endswith('.json'):
                    continue
                try:
                    newest = max(newest, entry.stat().st_mtime)
                except OSError:
                    continue
    except OSError:
        return 0.0
    return newest


def _index_edits_cameras(scope, key, gb_index):
    """把 `_edits/<scope>.json` 里人工新增的相机登记进国标码索引。

    只认 `cameras.added`：`moved` 是给已有点位挪位置的，那些码本来就在产物里。
    返回登记了几个（0 表示这层没有人工新增，属于绝大多数情况）。
    """
    if not scope:
        return 0
    path = os.path.join(EDITS_DIR, scope + '.json')
    try:
        with open(path, encoding='utf-8') as fh:
            data = json.load(fh)
    except (OSError, ValueError):
        return 0
    added = ((data.get('cameras') or {}).get('added')) or []
    if not isinstance(added, list):
        return 0
    count = 0
    for row in added:
        if not isinstance(row, dict):
            continue
        gb = (row.get('gb') or '').strip()
        if not gb:
            continue
        # setdefault：产物里已经有这个码就不抢。和前端 concatAddedCameras 的
        # "产物优先"是同一条规矩，两边口径必须一致。
        gb_index.setdefault(gb, key)
        count += 1
    return count


def _resolve_scene_path(scene_source):
    """`scene_source` 是相对 prototype-ui 的路径，翻成磁盘绝对路径。

    同时挡住路径穿越：解析结果必须仍在 building_model 目录内。
    """
    if not scene_source:
        return None
    path = os.path.normpath(os.path.join(PROTOTYPE_UI, scene_source))
    if not path.startswith(HERE):
        return None
    return path


def _build_base_catalog(force=False):
    """目录的**产物那一半**：读 38 个场景产物建索引，实测约 370ms。

    只随 campus_scene.json 的 mtime 失效 —— 它和人工修正无关，
    人工保存不该让它重建（见 build_scope_catalog 的注释）。
    """
    if not os.path.exists(CAMPUS_SCENE):
        return {'buildings': [], 'underground': [], 'outdoor': None}, {}, {}, {}
    mtime = os.path.getmtime(CAMPUS_SCENE)
    if (not force and _scope_cache['catalog'] is not None
            and _scope_cache['mtime'] == mtime):
        return (_scope_cache['catalog'], _scope_cache['gb_index'],
                _scope_cache['file_index'], _scope_cache['edits_index'])

    with open(CAMPUS_SCENE, encoding='utf-8') as fh:
        scene = json.load(fh)

    catalog = {'buildings': [], 'underground': [], 'outdoor': {
        'key': OUTDOOR_KEY, 'label': '室外点位',
        'camera_count': len(scene.get('outdoor_cameras', {}).get('cameras', []) or []),
    }}
    gb_index = {}
    file_index = {}
    # 人工修正 scope（`T1_4F`）→ 楼层权限 key（`B1:F4`）。
    # 前端只知道前者（campus_scene 的 floor 对象里没有楼栋 id），
    # 但判权用的是后者，翻译只能放在服务端做。
    edits_index = {}

    def index_scene_file(scene_source, key):
        path = _resolve_scene_path(scene_source)
        if not path:
            return 0
        file_index[os.path.normcase(path)] = key
        es = _edits_scope(scene_source)
        if es:
            edits_index.setdefault(es, key)
        try:
            with open(path, encoding='utf-8') as fh:
                data = json.load(fh)
        except (OSError, ValueError):
            return 0
        count = 0
        for cam in (data.get('cameras') or []):
            gb = (cam.get('gb') or '').strip()
            if gb:
                gb_index.setdefault(gb, key)
                count += 1
        return count

    # 地上楼栋。1号楼的楼层挂在顶层 t1_floors，其余在 building.floors_list ——
    # 这是既有数据结构，别在这里"顺手统一"，改了会牵动前端。
    t1_floors = scene.get('t1_floors') or []
    for building in scene.get('buildings', []):
        bid = building.get('id')
        rows = building.get('floors_list') or (t1_floors if bid == 'B1' else [])
        floors = []
        for floor in rows:
            fid = floor.get('id')
            if not fid:
                continue
            key = _floor_key(bid, fid)
            cams = index_scene_file(floor.get('scene_source'), key)
            floors.append({
                'key': key, 'floor_id': fid, 'label': floor.get('label') or fid,
                'available': floor.get('availability') == 'ready',
                'camera_count': cams,
            })
        catalog['buildings'].append({
            'id': bid, 'name': building.get('name') or bid, 'floors': floors,
        })

    for level in scene.get('underground', []):
        lid = level.get('id')
        key = _floor_key('D', lid)
        cams = index_scene_file(level.get('scene_source'), key)
        catalog['underground'].append({
            'key': key, 'id': lid, 'label': level.get('name') or lid,
            'camera_count': cams or level.get('camera_count') or 0,
        })

    for cam in (scene.get('outdoor_cameras', {}).get('cameras') or []):
        gb = (cam.get('gb') or '').strip()
        if gb:
            gb_index.setdefault(gb, OUTDOOR_KEY)
    # 室外的相机直接挂在 campus_scene 里、没有独立的 scene_source，
    # 所以它的人工修正 scope 是写死的 'OUTDOOR'（前端 startOutdoorEdit 用的同一个）。
    # 室外的相机直接挂在 campus_scene 里、没有独立的 scene_source，
    # 所以它的人工修正 scope 是写死的 'OUTDOOR'（前端 startOutdoorEdit 用的同一个）。
    edits_index.setdefault(OUTDOOR_KEY, OUTDOOR_KEY)

    _scope_cache.update(mtime=mtime, catalog=catalog, gb_index=gb_index,
                        file_index=file_index, edits_index=edits_index)
    return catalog, gb_index, file_index, edits_index


def _build_edits_overlay(edits_index, force=False):
    """目录的**人工新增那一半**：扫 `_edits/*.json` 的 `cameras.added`。

    ★ 为什么要和产物那一半分开（2026-09-15 实测定的）：
      人工修正**每保存一次** `_edits` 的 mtime 就变一次。如果两半共用一个缓存键，
      每次改个房间名都会把 38 个场景产物重读一遍 —— 实测 372ms，而其中
      99% 的工作和 `_edits` 毫无关系。分开之后这里只读 28 个小 json。

    @returns (gb, counts) —— gb: {国标码: 楼层key}；counts: {楼层key: 人工新增几台}
    """
    mt = _edits_mtime()
    if not force and _edits_cache['mtime'] == mt:
        return _edits_cache['gb'], _edits_cache['counts']
    gb = {}
    counts = {}
    try:
        names = [e.name for e in os.scandir(EDITS_DIR) if e.name.endswith('.json')]
    except OSError:
        names = []
    for name in names:
        scope = name[:-len('.json')]
        key = edits_index.get(scope)
        # 认不出对应楼层的 scope 直接跳过。典型的是 8号楼的 `T6_3F-13F`
        # —— 那是 11 层共用的**墙** scope，不对应单独一层，相机不该落在它上面。
        if not key:
            continue
        n = _index_edits_cameras(scope, key, gb)
        if n:
            counts[key] = counts.get(key, 0) + n
    _edits_cache.update(mtime=mt, gb=gb, counts=counts)
    return gb, counts


def _catalog_with_added(catalog, counts):
    """把人工新增的台数并进目录的 camera_count（/admin 的"这层有几台"要准）。

    浅拷贝而不是就地改：catalog 是缓存对象，就地加会在每次调用时累积。
    没有人工新增时原样返回，不付这份拷贝的代价。
    """
    if not counts or not catalog.get('outdoor'):
        return catalog
    out = {'buildings': [], 'underground': [], 'outdoor': dict(catalog['outdoor'])}
    for b in catalog['buildings']:
        floors = []
        for f in b['floors']:
            n = counts.get(f['key'], 0)
            floors.append({**f, 'camera_count': f['camera_count'] + n} if n else f)
        out['buildings'].append({**b, 'floors': floors})
    for u in catalog['underground']:
        n = counts.get(u['key'], 0)
        out['underground'].append({**u, 'camera_count': u['camera_count'] + n} if n else u)
    out['outdoor']['camera_count'] += counts.get(OUTDOOR_KEY, 0)
    return out


def build_scope_catalog(force=False):
    """从 campus_scene.json 生成"可分配的权限点"目录，同时建两张反查表：

      gb_index    国标码 → 楼层 key      （/api/play 靠它判越权）
      file_index  产物磁盘路径 → 楼层 key（静态产物请求靠它判越权）

    两半各自失效：**产物**那一半随 campus_scene.json 的 mtime，**人工新增**那一半
    随 `_edits/*.json` 的 mtime。后者存在是因为相机点位可以人工新增（2026-09-15）：
    人加完点保存，下一秒就该能播，不能等重启。
    """
    catalog, gb_index, file_index, edits_index = _build_base_catalog(force)
    overlay_gb, counts = _build_edits_overlay(edits_index or {}, force)
    if not overlay_gb:
        # 绝大多数时候没有人工新增的相机：直接交出缓存对象，零额外开销。
        return catalog, gb_index, file_index
    merged = dict(gb_index)
    for code, key in overlay_gb.items():
        # setdefault：产物里已经有这个码就不抢，和前端 concatAddedCameras
        # 的"产物优先"是同一条规矩。
        merged.setdefault(code, key)
    return _catalog_with_added(catalog, counts), merged, file_index


def key_for_edit_scope(scope):
    """人工修正 scope → 楼层权限 key。认不出返回 None（调用方据此拒绝）。

    8号楼 3F~13F 的墙 scope 是 `T6_3F-13F`（11 层共用），它**不对应单独一层**，
    所以这里查不到 —— 这是对的：相机只能加到具体某一层，不能加到父 scope 上。
    """
    build_scope_catalog()
    return (_scope_cache.get('edits_index') or {}).get((scope or '').strip())


def all_scope_keys():
    catalog, _, _ = build_scope_catalog()
    keys = [OUTDOOR_KEY]
    for building in catalog['buildings']:
        keys.extend(floor['key'] for floor in building['floors'])
    keys.extend(level['key'] for level in catalog['underground'])
    return keys


# ────────────────────────── 判权 ──────────────────────────

def current_user():
    username = session.get('username')
    if not username:
        return None
    user = find_user(username)
    if not user or user.get('disabled'):
        return None
    # 只有本地密码登录建立此会话。重设密码会更换盐值并撤销旧会话。
    if not user.get('hash') or not user.get('salt') or session.get('local_version') != user['salt']:
        return None
    return user


def can_administer(user):
    return (user.get('role') == 'admin' and not user.get('disabled')
            and bool(user.get('hash') and user.get('salt')))


def is_admin(user=None):
    user = user if user is not None else current_user()
    return bool(user and user.get('role') == 'admin')


def user_scope_keys(user):
    if not user:
        return set()
    if user.get('role') == 'admin':
        return set(all_scope_keys())
    floors = (user.get('scopes') or {}).get('floors') or []
    return {str(k) for k in floors}


def can_view(user, key):
    if not user or not key:
        return False
    if user.get('role') == 'admin':
        return True
    return key in user_scope_keys(user)


# 可以单独授予的能力（和"看哪几层"是两回事）。
#   add_camera：往 3D 里添加相机点位（写 `_edits` 的 cameras.added）。
#
# 用户 2026-09-15：「只让管理员才有添加相机、添加相机点位的权利，
# 在权限分配的时候也要加上这个功能」—— 所以默认**只有管理员有**，
# 但它是一个可以在 /admin 里显式分配出去的开关，不是写死的角色判断。
#
# ★ 为什么它不能只是前端隐藏一个面板：加相机会**扩大这个人能看到的画面范围**
#   —— 他把一台相机加进自己有权的层，`/api/play` 的判权就会放行它。
#   所以这一条必须和"看哪几层"一样，在服务端每次写入时判。
GRANTABLE_PERMS = ('add_camera',)


def can_add_camera(user=None):
    user = user if user is not None else current_user()
    if not user:
        return False
    if user.get('role') == 'admin':
        return True
    return bool((user.get('perms') or {}).get('add_camera'))


def normalize_perms(raw):
    """把任意形状的 perms 收成 {已知键: bool}，未知键丢掉。"""
    src = raw if isinstance(raw, dict) else {}
    return {name: bool(src.get(name)) for name in GRANTABLE_PERMS}


def key_for_gb(gb):
    _, gb_index, _ = build_scope_catalog()
    return gb_index.get((gb or '').strip())


def key_for_path(path):
    """磁盘路径 → 楼层 key。不是场景产物就返回 None（调用方据此放行）。"""
    _, _, file_index = build_scope_catalog()
    return file_index.get(os.path.normcase(os.path.normpath(path)))


# ────────────────────────── 数据过滤 ──────────────────────────

def filter_campus_scene(scene, user):
    """把 campus_scene 按权限裁一遍。

    ★ 无权的楼栋**保留外壳、标记 denied**，不整栋删掉：
      园区总览突然缺一栋楼会让人以为数据坏了，而楼栋轮廓本身不含任何监控信息。
      真正敏感的是**楼层入口、相机点位、取流地址**，这些才是这里要摘干净的。
    """
    if is_admin(user):
        return scene
    allowed = user_scope_keys(user)

    def strip_floor(row, key):
        """无权的层：标成 denied，**几何/渲染字段原样保留**。

        ★ 第一版把字段摘得只剩 id/label，园区 3D 直接启动失败
          （`Cannot read properties of undefined (reading 'forEach')`）——
          楼栋外壳、楼层板、炸开动画都要读那些字段，摘了等于把页面打碎。

        安全上不需要摘：真正的闸门是**产物文件 403** 和 **/api/play 403**，
        知道 `scene_source` 这个路径也拉不到里面的相机。这里只负责让 UI
        知道"这一层你进不去"。留下的都是楼栋轮廓尺寸一类的几何元数据，
        不含任何点位、国标码、取流信息。
        """
        kept = dict(row)
        kept['availability'] = 'denied'
        kept['access'] = 'denied'
        return kept

    out = dict(scene)
    t1_out = []
    for row in scene.get('t1_floors') or []:
        key = _floor_key('B1', row.get('id'))
        t1_out.append(row if key in allowed else strip_floor(row, key))
    if 't1_floors' in scene:
        out['t1_floors'] = t1_out

    buildings = []
    for building in scene.get('buildings', []):
        bid = building.get('id')
        item = dict(building)
        rows = building.get('floors_list')
        if rows is not None:
            item['floors_list'] = [
                row if _floor_key(bid, row.get('id')) in allowed else strip_floor(row, None)
                for row in rows
            ]
            item['accessible_floors'] = sum(
                1 for row in rows if _floor_key(bid, row.get('id')) in allowed)
        elif bid == 'B1':
            item['accessible_floors'] = sum(
                1 for row in (scene.get('t1_floors') or [])
                if _floor_key('B1', row.get('id')) in allowed)
        else:
            item['accessible_floors'] = 0
        buildings.append(item)
    out['buildings'] = buildings

    ug = []
    for level in scene.get('underground', []):
        key = _floor_key('D', level.get('id'))
        if key in allowed:
            ug.append(level)
        else:
            kept = dict(level)          # 同上：地下楼板也要靠这些字段才画得出来
            kept['availability'] = 'denied'
            kept['access'] = 'denied'
            kept['camera_count'] = 0
            ug.append(kept)
    out['underground'] = ug

    outdoor = dict(scene.get('outdoor_cameras') or {})
    if OUTDOOR_KEY not in allowed:
        outdoor['cameras'] = []
        outdoor['access'] = 'denied'
        outdoor['positioned_official'] = 0
    out['outdoor_cameras'] = outdoor
    out['__viewer'] = {
        'username': user.get('username'),
        'role': user.get('role'),
        'allowed_count': len(allowed),
    }
    return out


# ────────────────────────── 装饰器 ──────────────────────────

def login_required(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        if not current_user():
            return jsonify(error='未登录', code='unauthenticated'), 401
        return fn(*args, **kwargs)
    return wrapper


def admin_required(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        user = current_user()
        if not user:
            return jsonify(error='未登录', code='unauthenticated'), 401
        if user.get('role') != 'admin':
            return jsonify(error='需要管理员权限', code='forbidden'), 403
        return fn(*args, **kwargs)
    return wrapper


USERNAME_RE = re.compile(r'^[A-Za-z0-9_.-]{2,32}$')


def valid_username(name):
    return bool(name and USERNAME_RE.match(name))
