#!/usr/bin/env python3
"""不装 Docker，从 Docker Hub 拉一个公开镜像并解成目录。用法：pull_image.py <repo> <tag> <arch> <输出目录>
每层按 sha256 校验；按层顺序解包并处理 whiteout。要用 root 跑（保留属主、设备节点和扩展属性）。"""
import hashlib, json, os, shutil, subprocess, sys, time, urllib.request

repo, tag, arch, out = sys.argv[1:5]
cache = out + '.layers'
os.makedirs(cache, exist_ok=True)


def token():
    u = 'https://auth.docker.io/token?service=registry.docker.io&scope=repository:%s:pull' % repo
    return json.load(urllib.request.urlopen(u, timeout=60))['token']


def get(path, accept=None):
    h = {'Authorization': 'Bearer ' + token()}
    if accept:
        h['Accept'] = accept
    return urllib.request.urlopen(urllib.request.Request('https://registry-1.docker.io/v2/%s/%s' % (repo, path), headers=h), timeout=120)


ACC = ', '.join(['application/vnd.oci.image.index.v1+json', 'application/vnd.docker.distribution.manifest.list.v2+json',
                 'application/vnd.oci.image.manifest.v1+json', 'application/vnd.docker.distribution.manifest.v2+json'])
m = json.load(get('manifests/' + tag, ACC))
if 'manifests' in m:
    d = [x for x in m['manifests'] if x.get('platform', {}).get('architecture') == arch][0]['digest']
    m = json.load(get('manifests/' + d, ACC))
cfg = json.load(get('blobs/' + m['config']['digest']))
json.dump(cfg.get('config', {}), open(out + '.config.json', 'w'), indent=1)
total = sum(l['size'] for l in m['layers'])
print('层数 %d，共 %.0f MB' % (len(m['layers']), total / 1e6), flush=True)
files = []
for i, l in enumerate(m['layers']):
    dg = l['digest']
    f = os.path.join(cache, dg.split(':')[1])
    for attempt in range(8):
        if os.path.exists(f) and os.path.getsize(f) == l['size']:
            break
        have = os.path.getsize(f) if os.path.exists(f) else 0
        t0 = time.time()
        try:
            # 令牌放在请求头；跳转到存储节点时不能带着它，所以用 curl（它跨主机跳转默认丢掉 Authorization）
            subprocess.run(['curl', '-fsSL', '--retry', '3', '--speed-limit', '20000', '--speed-time', '60', '-C', str(have),
                            '-H', 'Authorization: Bearer ' + token(), '-o', f,
                            'https://registry-1.docker.io/v2/%s/blobs/%s' % (repo, dg)], check=True)
        except subprocess.CalledProcessError as e:
            print('  第 %d 层下载出错（%s），重试' % (i, e.returncode), flush=True)
            time.sleep(5)
    h = hashlib.sha256()
    with open(f, 'rb') as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b''):
            h.update(chunk)
    if 'sha256:' + h.hexdigest() != dg:
        sys.exit('第 %d 层校验不对' % i)
    print('  第 %d 层 OK %.0f MB' % (i, l['size'] / 1e6), flush=True)
    files.append(f)

shutil.rmtree(out, ignore_errors=True)
os.makedirs(out)
for f in files:
    names = subprocess.run(['tar', '-tf', f], capture_output=True, text=True, check=True).stdout.splitlines()
    for n in names:
        base = os.path.basename(n.rstrip('/'))
        parent = os.path.join(out, os.path.dirname(n.rstrip('/')))
        assert os.path.realpath(parent).startswith(os.path.realpath(out)) or not os.path.exists(parent), n
        if base == '.wh..wh..opq' and os.path.isdir(parent):
            for x in os.listdir(parent):
                p = os.path.join(parent, x)
                shutil.rmtree(p) if os.path.isdir(p) and not os.path.islink(p) else os.remove(p)
        elif base.startswith('.wh.'):
            p = os.path.join(parent, base[4:])
            if os.path.isdir(p) and not os.path.islink(p):
                shutil.rmtree(p)
            elif os.path.lexists(p):
                os.remove(p)
    subprocess.run(['tar', '-xf', f, '-C', out, '--numeric-owner', '--xattrs', '--xattrs-include=*', '--exclude=.wh.*'], check=True)
shutil.rmtree(cache)
print('DONE', out, flush=True)
