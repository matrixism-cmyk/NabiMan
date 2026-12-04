#!/usr/bin/env python3
"""packaging/nabiman-update in a throwaway prefix: install, update, automatic rollback,
--rollback, downgrade and signature refusals, legacy adoption and pruning; the state file
it writes at each stage, its history, the lock, the data snapshot and a mirror; and the
same in a layout without systemd (packaging/nabiman-managed-setup, --conf): set up, run by
the start script's own loop, updated, rolled back by itself and by hand, a development
build replaced by a release.

The "server" in each fixture package is a tiny Python HTTP server; version "bad" exits at
once, so its health check fails. Packages are signed with a throwaway in-memory key
(needs the `cryptography` package; skipped without it). Runs without root.
"""
import base64,fcntl,hashlib,io,json,os,pathlib,shutil,socket,subprocess,sys,tarfile,tempfile,time,unittest
HERE=pathlib.Path(__file__).resolve().parent;ROOT=HERE.parent;UPDATE=ROOT/'packaging/nabiman-update'
sys.path.insert(0,str(HERE))
try:
 from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
 from cryptography.hazmat.primitives import serialization
except ImportError:Ed25519PrivateKey=None
SERVER='''#!/usr/bin/env python3
import http.server,os,sys
VERSION=%r
if VERSION.endswith('bad'):sys.exit(3)
class H(http.server.BaseHTTPRequestHandler):
 def do_GET(self):
  code,body=(200,b'<html>'+VERSION.encode()+b'</html>') if self.path=='/' else (401,b'{}') if self.path.startswith('/api/') else (404,b'')
  self.send_response(code);self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
 def log_message(self,*a):pass
http.server.HTTPServer(('127.0.0.1',int(os.environ.get('PORT') or os.environ['NABIMAN_PORT'])),H).serve_forever()
'''
# Stands in for `nabiman-recovery snapshot DATA OUT`: one file that says what it copied.
RECOVERY=b'''#!/bin/sh
[ "$1" = snapshot ] || exit 2
[ -f "$2/users.json" ] || exit 3
cp "$2/users.json" "$3/nabiman-state-fixture.tar.gz"
'''
def package(path,version,arch):
 files={'nabiman-server':(SERVER%version).encode(),'nabiman-privileged-helper':b'#!/bin/sh\n','nabiman-recovery':RECOVERY,'management-recovery.py':b'#\n',
  'verify-release.py':(HERE/'verify-release.py').read_bytes(),'static/index.html':b'<html>'+version.encode()+b'</html>','static/release-inventory.json':b'{}','static/release-bom.cdx.json':b'{}',
  'LICENSE':b'x','NOTICE':b'x','THIRD_PARTY_LICENSES.md':b'x','VERSION':(version+'\n').encode(),'nabiman.service':b'[Service]\n','packaging/nabiman-update':UPDATE.read_bytes(),
  'packaging/nabiman-managed-setup':(ROOT/'packaging/nabiman-managed-setup').read_bytes(),'packaging/nabiman-managed-start.sh.example':(ROOT/'packaging/nabiman-managed-start.sh.example').read_bytes()}
 mode=lambda n:0o755 if n in ('nabiman-server','nabiman-privileged-helper','nabiman-recovery','management-recovery.py','verify-release.py','packaging/nabiman-update','packaging/nabiman-managed-setup') else 0o644
 manifest={'schema_version':1,'kind':'unsigned-package-file-manifest','files':{'nabiman/'+n:{'sha256':hashlib.sha256(b).hexdigest(),'size':len(b),'mode':mode(n)} for n,b in files.items()}}
 with tarfile.open(path,'w:gz') as t:
  for n,b in list(files.items())+[('release-manifest.json',json.dumps(manifest).encode())]:
   m=tarfile.TarInfo('nabiman/'+n);m.size=len(b);m.mode=mode(n) if n!='release-manifest.json' else 0o644;t.addfile(m,io.BytesIO(b))
@unittest.skipIf(Ed25519PrivateKey is None,'cryptography is not installed: cannot sign fixtures')
class Update(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.dir=pathlib.Path(self.tmp.name);self.prefix=self.dir/'root'
  self.arch={'x86_64':'x86_64','aarch64':'aarch64','arm64':'aarch64'}[os.uname().machine];self.asset='nabiman-linux-'+self.arch+'.tar.gz'
  self.key=Ed25519PrivateKey.generate();self.key_id=os.urandom(8)
  raw=self.key.public_key().public_bytes(serialization.Encoding.Raw,serialization.PublicFormat.Raw)
  (self.prefix/'etc/nabiman').mkdir(parents=True);self.data=self.prefix/'var/lib/nabiman';self.data.mkdir(parents=True);(self.data/'users.json').write_text('["data"]');self.state_dir=self.prefix/'var/lib/nabiman-update'
  (self.prefix/'etc/nabiman/release.pub').write_text('untrusted comment: test\n'+base64.b64encode(b'Ed'+self.key_id+raw).decode()+'\n')
  with socket.socket() as s:s.bind(('127.0.0.1',0));self.port=s.getsockname()[1]
  restart=self.dir/'restart.sh';self.pidfile=self.dir/'pid'
  restart.write_text(f'''pid=$(cat {self.pidfile} 2>/dev/null) && kill $pid 2>/dev/null; sleep 0.3
PORT={self.port} setsid {self.prefix}/usr/local/bin/nabiman-server >/dev/null 2>&1 < /dev/null & echo $! > {self.pidfile}
''')
  self.env=dict(os.environ,NABIMAN_PREFIX=str(self.prefix),NABIMAN_RESTART_CMD='bash '+str(restart));self.loop=None
 def tearDown(self):
  try:os.kill(int(self.pidfile.read_text()),15)
  except (OSError,ValueError):pass
  if self.loop:
   self.loop.terminate()
   try:self.loop.wait(10)
   except subprocess.TimeoutExpired:os.killpg(self.loop.pid,9)
  self.tmp.cleanup()
 def build(self,version,sign=True,comment_file=None):
  d=self.dir/('pkg-'+version);d.mkdir(exist_ok=True);archive=d/self.asset;package(archive,version,self.arch)
  if sign:
   message=hashlib.blake2b(archive.read_bytes(),digest_size=64).digest();sig=self.key.sign(message)
   comment='nabiman version:'+version+' file:'+(comment_file or self.asset);glob=self.key.sign(sig+comment.encode())
   (d/(self.asset+'.minisig')).write_text('untrusted comment: t\n'+base64.b64encode(b'ED'+self.key_id+sig).decode()+'\ntrusted comment: '+comment+'\n'+base64.b64encode(glob).decode()+'\n')
  return archive
 def run_update(self,*args):
  return subprocess.run(['bash',str(UPDATE),'--health-url',f'http://127.0.0.1:{self.port}','--health-timeout','8',*args],env=self.env,capture_output=True,text=True)
 def install(self,version):
  # As install.sh does: verify and extract, then place.
  archive=self.build(version);out=self.dir/('x-'+version)
  subprocess.run([sys.executable,str(HERE/'verify-release.py'),str(archive),'--public-key-file',str(self.prefix/'etc/nabiman/release.pub'),'--require-signature','--extract-to',str(out)],check=True,capture_output=True)
  r=self.run_update('--from-verified-dir',str(out/'nabiman'));self.assertEqual(r.returncode,0,r.stderr)
 def current(self):return os.readlink(self.prefix/'usr/local/lib/nabiman/current')
 def answers(self):
  import urllib.request
  with urllib.request.urlopen(f'http://127.0.0.1:{self.port}/',timeout=3) as r:return r.read().decode()
 def state(self):return json.loads((self.state_dir/'state.json').read_text())
 def history(self):return [json.loads(l) for l in (self.state_dir/'history.jsonl').read_text().splitlines()]
 def snapshots(self):return sorted(p.name for p in (self.state_dir/'snapshots').iterdir()) if (self.state_dir/'snapshots').is_dir() else []
 def test_update_rollback_and_refusals(self):
  self.install('v1.0.0');self.assertEqual(self.current(),'v1.0.0')
  self.assertFalse((self.state_dir/'state.json').exists(),'placing a verified package is not a recorded run')
  self.assertEqual(os.readlink(self.prefix/'usr/local/bin/nabiman-server'),str(self.prefix/'usr/local/lib/nabiman/current/nabiman-server'))
  self.assertEqual(os.readlink(self.prefix/'usr/local/share/nabiman/static'),str(self.prefix/'usr/local/lib/nabiman/current/static'))
  r=self.run_update('--archive',str(self.build('v1.1.0')));self.assertEqual(r.returncode,0,r.stdout+r.stderr)
  self.assertEqual(self.current(),'v1.1.0');self.assertIn('v1.1.0',self.answers())
  # Every stage is in the state file, in order, and the data was copied before the switch.
  state=self.state();self.assertEqual((state['schema'],state['action'],state['stage'],state['from'],state['to'],state['error']),(1,'update','done','v1.0.0','v1.1.0',None))
  self.assertEqual([s['stage'] for s in state['stages']],['download','verify','backup','switch','restart','health','done'])
  self.assertTrue(all(s['at'].endswith('Z') for s in state['stages']) and state['started_at']<=state['updated_at'])
  snapshot=pathlib.Path(state['snapshot']);self.assertEqual(snapshot.parent,self.state_dir/'snapshots');self.assertTrue(snapshot.name.startswith('pre-v1.1.0-'))
  self.assertEqual((snapshot/'nabiman-state-fixture.tar.gz').read_text(),'["data"]');self.assertEqual(snapshot.stat().st_mode&0o777,0o700);self.assertEqual((self.state_dir/'snapshots').stat().st_mode&0o777,0o700)
  self.assertEqual((self.state_dir/'state.json').stat().st_mode&0o777,0o644);self.assertEqual(self.history(),[state])
  self.assertEqual((self.data/'users.json').read_text(),'["data"]','the data itself is never changed')
  # A version that does not come up: back to v1.1.0 by itself, previous still v1.0.0.
  r=self.run_update('--archive',str(self.build('v1.2.0-bad')),'--allow-downgrade')
  self.assertNotEqual(r.returncode,0);self.assertIn('rolled back to v1.1.0',r.stderr)
  self.assertEqual(self.current(),'v1.1.0');self.assertIn('v1.1.0',self.answers())
  self.assertEqual(os.readlink(self.prefix/'usr/local/lib/nabiman/previous'),'v1.0.0')
  state=self.state();self.assertEqual((state['stage'],state['from'],state['to']),('rolled_back','v1.1.0','v1.2.0-bad'));self.assertIn('did not come up healthy',state['error']);self.assertIn('rolled back to v1.1.0',state['error'])
  self.assertEqual([s['stage'] for s in state['stages']][-3:],['restart','health','rolled_back']);self.assertEqual([h['stage'] for h in self.history()],['done','rolled_back'])
  # Unsigned, signed for another file, older without --allow-downgrade: refused, nothing changes.
  for archive,why in [(self.build('v1.3.0',sign=False),'unsigned'),(self.build('v1.4.0',comment_file='other.tar.gz'),'other file'),(self.build('v0.9.0'),'downgrade')]:
   with self.subTest(why):
    r=self.run_update('--archive',str(archive));self.assertNotEqual(r.returncode,0,why);self.assertEqual(self.current(),'v1.1.0')
    state=self.state();self.assertEqual(state['stage'],'failed',why);self.assertTrue(state['error'],why);self.assertNotIn('switch',[s['stage'] for s in state['stages']],why)
  r=self.run_update('--rollback');self.assertEqual(r.returncode,0,r.stderr);self.assertEqual(self.current(),'v1.0.0');self.assertIn('v1.0.0',self.answers())
  state=self.state();self.assertEqual((state['action'],state['stage'],state['from'],state['to']),('rollback','done','v1.1.0','v1.0.0'))
  self.assertEqual([s['stage'] for s in state['stages']],['switch','restart','health','done']);self.assertEqual(len(self.history()),6)
  listing=self.run_update('--list').stdout;self.assertIn('v1.0.0 (current)',listing);self.assertIn('v1.1.0 (previous)',listing)
 def test_lock_snapshots_and_mirror(self):
  self.install('v3.0.0');r=self.run_update('--archive',str(self.build('v3.1.0')));self.assertEqual(r.returncode,0,r.stderr);before=self.state()
  # Another run holds the lock: refused at once, nothing changed, the other run's state left alone.
  with open(self.state_dir/'lock','a') as held:
   fcntl.flock(held,fcntl.LOCK_EX)
   for args in (['--archive',str(self.build('v3.2.0'))],['--rollback']):
    r=self.run_update(*args);self.assertNotEqual(r.returncode,0);self.assertIn('another update or rollback is running',r.stderr)
   self.assertEqual(self.current(),'v3.1.0');self.assertEqual(self.state(),before);self.assertEqual(len(self.history()),1)
  # The server it restarted does not keep the lock: the next run goes ahead.
  r=self.run_update('--archive',str(self.build('v3.2.0')),'--snapshot-keep','2');self.assertEqual(r.returncode,0,r.stderr);time.sleep(1.1)
  r=self.run_update('--archive',str(self.build('v3.3.0')),'--snapshot-keep','2');self.assertEqual(r.returncode,0,r.stderr)
  self.assertEqual([n[:11] for n in self.snapshots()],['pre-v3.2.0-','pre-v3.3.0-'],'the newest two')
  # No snapshot when asked, or when the setting says none; a failing snapshot stops before the switch.
  r=self.run_update('--archive',str(self.build('v3.4.0')),'--no-snapshot');self.assertEqual(r.returncode,0,r.stderr);self.assertIsNone(self.state()['snapshot']);self.assertEqual(len(self.snapshots()),2)
  (self.prefix/'etc/nabiman/nabiman.env').write_text('NABIMAN_UPDATE_SNAPSHOT_KEEP=0\n')
  r=self.run_update('--archive',str(self.build('v3.5.0')));self.assertEqual(r.returncode,0,r.stderr);self.assertIsNone(self.state()['snapshot'])
  (self.data/'users.json').unlink();(self.prefix/'etc/nabiman/nabiman.env').write_text('NABIMAN_DATA_DIR="%s"\n'%self.data)
  r=self.run_update('--archive',str(self.build('v3.6.0')));self.assertNotEqual(r.returncode,0);self.assertIn('data snapshot failed',r.stderr);self.assertEqual(self.current(),'v3.5.0')
  state=self.state();self.assertEqual((state['stage'],[s['stage'] for s in state['stages']]),('failed',['download','verify','backup','failed']))
  (self.data/'users.json').write_text('[]')
  # A mirror laid out like GitHub's releases, named in nabiman.env; the version asked for must be the one received.
  mirror=self.dir/'mirror';(mirror/'download/v3.7.0').mkdir(parents=True);(mirror/'download/v3.8.0').mkdir()
  for name in (self.asset,self.asset+'.minisig'):shutil.copy(self.build('v3.7.0').parent/name,mirror/'download/v3.7.0'/name);shutil.copy(self.build('v3.7.0').parent/name,mirror/'download/v3.8.0'/name)
  (self.prefix/'etc/nabiman/nabiman.env').write_text('NABIMAN_UPDATE_BASE_URL=file://%s\n'%mirror)
  r=self.run_update('--version','v3.8.0');self.assertNotEqual(r.returncode,0);self.assertIn('the package is v3.7.0, not the requested v3.8.0',r.stderr);self.assertEqual(self.current(),'v3.5.0')
  r=self.run_update('--version','v3.7.0');self.assertEqual(r.returncode,0,r.stderr);self.assertEqual(self.current(),'v3.7.0')
  state=self.state();self.assertEqual((state['stage'],state['from'],state['to']),('done','v3.5.0','v3.7.0'));self.assertTrue(state['snapshot'])
 def test_keep_and_legacy_adoption(self):
  bin_dir=self.prefix/'usr/local/bin';bin_dir.mkdir(parents=True);(bin_dir/'nabiman-server').write_text((SERVER%'legacy'));(bin_dir/'nabiman-server').chmod(0o755)
  (self.prefix/'usr/local/share/nabiman/static').mkdir(parents=True);(self.prefix/'usr/local/share/nabiman/static/index.html').write_text('<html>legacy</html>')
  self.install('v2.0.0');lib=self.prefix/'usr/local/lib/nabiman'
  legacy=[p.name for p in lib.iterdir() if p.name.startswith('legacy-')];self.assertEqual(len(legacy),1)
  self.assertEqual(os.readlink(lib/'previous'),legacy[0]);self.assertTrue((lib/legacy[0]/'static/index.html').is_file())
  for v in ['v2.1.0','v2.2.0','v2.3.0']:
   r=self.run_update('--archive',str(self.build(v)),'--keep','3');self.assertEqual(r.returncode,0,r.stderr);time.sleep(0.05)
  kept=sorted(p.name for p in lib.iterdir() if p.is_dir() and not p.is_symlink() and not p.name.startswith('.'))
  self.assertEqual(kept,['v2.1.0','v2.2.0','v2.3.0'])
 # --- the configured layout (no systemd): everything under one directory, named by update.conf ---
 def extracted(self,version):
  archive=self.build(version);out=self.dir/('x-'+version)
  if not out.exists():subprocess.run([sys.executable,str(HERE/'verify-release.py'),str(archive),'--public-key-file',str(self.prefix/'etc/nabiman/release.pub'),'--require-signature','--extract-to',str(out)],check=True,capture_output=True)
  return out/'nabiman'
 def managed(self,*args,env=None):
  # No NABIMAN_PREFIX, no NABIMAN_RESTART_CMD: only what update.conf says.
  clean={k:v for k,v in os.environ.items() if not k.startswith('NABIMAN_')}|{'HOME':str(self.dir/'home')}|(env or {})
  return subprocess.run([str(a) for a in args],env=clean,capture_output=True,text=True)
 def test_configured_layout_without_systemd(self):
  opt=self.dir/'opt';lib=opt/'releases';state=opt/'update-state';data=self.dir/'data';data.mkdir();(data/'users.json').write_text('["managed"]');(self.dir/'home').mkdir()
  pub=self.prefix/'etc/nabiman/release.pub';pkg=self.extracted('v5.0.0');setup=pkg/'packaging/nabiman-managed-setup'
  first=['bash',setup,'--prefix',opt,'--restart-cmd',f'{opt}/nabiman-start.sh --restart','--release-key',pub,'--port',self.port,'--data-dir',data]
  # The first time it must be told how to restart and which key to trust; nothing is left half made.
  r=self.managed('bash',setup,'--prefix',opt);self.assertNotEqual(r.returncode,0);self.assertIn('--restart-cmd',r.stderr);self.assertFalse((opt/'update.conf').exists())
  r=self.managed(*first);self.assertEqual(r.returncode,0,r.stdout+r.stderr);self.assertIn('Nothing was started',r.stdout);self.assertIn(f'{opt}/nabiman-start.sh',r.stdout)
  conf=dict(l.split('=',1) for l in (opt/'update.conf').read_text().splitlines() if '=' in l and not l.startswith('#'))
  self.assertEqual(conf,{'LIB_DIR':str(lib),'STATE_DIR':str(state),'CONFIG_DIR':str(opt),'DATA_DIR':str(data),'HEALTH_URL':f'http://127.0.0.1:{self.port}','RESTART_CMD':f'{opt}/nabiman-start.sh --restart'})
  self.assertEqual((os.readlink(lib/'current'),os.readlink(opt/'current'),(opt/'release.pub').read_text()),('v5.0.0','releases/current',pub.read_text()))
  self.assertEqual((opt/'update.conf').stat().st_mode&0o777,0o644);self.assertTrue(os.access(opt/'nabiman-start.sh',os.X_OK) and os.access(opt/'nabiman-update',os.X_OK))
  start=(opt/'nabiman-start.sh').read_text();self.assertIn(f'PREFIX={opt}\n',start);self.assertIn(f'export NABIMAN_PORT={self.port}\n',start);self.assertIn(f'export NABIMAN_DATA_DIR="{data}"\n',start)
  self.assertEqual(sorted(p.name for p in opt.iterdir()),['current','nabiman-start.sh','nabiman-update','release.pub','releases','update-state','update.conf'])
  with self.assertRaises(OSError,msg='nothing was started'):self.answers()
  # Again: the same result, the conf and the start script (which the operator edits) kept.
  (opt/'nabiman-start.sh').write_text(start+'# mine\n');before=(opt/'update.conf').read_text()
  r=self.managed(*first);self.assertEqual(r.returncode,0,r.stderr);self.assertIn('already installed and current',r.stdout)
  self.assertEqual(((opt/'update.conf').read_text(),(opt/'nabiman-start.sh').read_text()[-7:],os.readlink(lib/'current')),(before,'# mine\n','v5.0.0'))
  # No process manager: the start script's own loop keeps the server up; RESTART_CMD is its --restart.
  self.loop=subprocess.Popen([str(opt/'nabiman-start.sh'),'--loop'],env={'PATH':os.environ['PATH']},stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,start_new_session=True)
  def up(version):
   for _ in range(100):
    try:
     if version in self.answers():return True
    except OSError:pass
    time.sleep(0.1)
   return False
  self.assertTrue(up('v5.0.0'))
  update=lambda *a:self.managed(opt/'nabiman-update','--health-timeout','8',*a)
  self.state_dir=state
  r=update('--archive',self.build('v5.1.0'));self.assertEqual(r.returncode,0,r.stdout+r.stderr);self.assertEqual(os.readlink(lib/'current'),'v5.1.0');self.assertIn('v5.1.0',self.answers())
  s=self.state();self.assertEqual((s['action'],s['stage'],s['from'],s['to'],[x['stage'] for x in s['stages']]),('update','done','v5.0.0','v5.1.0',['download','verify','backup','switch','restart','health','done']))
  snapshot=pathlib.Path(s['snapshot']);self.assertEqual(snapshot.parent,state/'snapshots');self.assertEqual((snapshot/'nabiman-state-fixture.tar.gz').read_text(),'["managed"]')
  self.assertTrue((state/'lock').exists());self.assertEqual(self.history(),[s])
  # A version that exits at once: the loop cannot keep it up, and the updater goes back by itself.
  r=update('--archive',self.build('v5.2.0-bad'),'--allow-downgrade');self.assertNotEqual(r.returncode,0);self.assertIn('rolled back to v5.1.0',r.stderr)
  self.assertEqual((os.readlink(lib/'current'),os.readlink(lib/'previous')),('v5.1.0','v5.0.0'));self.assertTrue(up('v5.1.0'))
  s=self.state();self.assertEqual((s['stage'],s['to']),('rolled_back','v5.2.0-bad'));self.assertIn('did not come up healthy',s['error'])
  # One at a time, here too.
  with open(state/'lock','a') as held:
   fcntl.flock(held,fcntl.LOCK_EX);r=update('--rollback');self.assertNotEqual(r.returncode,0);self.assertIn('another update or rollback is running',r.stderr)
  r=update('--rollback');self.assertEqual(r.returncode,0,r.stderr);self.assertEqual(os.readlink(lib/'current'),'v5.0.0');self.assertTrue(up('v5.0.0'))
  self.assertEqual((self.state()['action'],[h['stage'] for h in self.history()]),('rollback',['done','rolled_back','done']))
  # A build deployed by hand goes in under its own name; a release may replace it without --allow-downgrade, and rollback returns to it.
  r=self.managed('bash',setup,'--prefix',opt,'--from-dir',self.extracted('v5.1.5'),'--name','dev-abc1234');self.assertEqual(r.returncode,0,r.stderr)
  self.assertEqual((os.readlink(lib/'current'),(lib/'dev-abc1234/VERSION').read_text().strip()),('dev-abc1234','v5.1.5'));self.assertIn('v5.0.0',self.answers(),'setup restarts nothing')
  r=update('--archive',self.build('v5.1.2'));self.assertEqual(r.returncode,0,r.stdout+r.stderr);self.assertEqual((os.readlink(lib/'current'),os.readlink(lib/'previous')),('v5.1.2','dev-abc1234'));self.assertTrue(up('v5.1.2'))
  self.assertEqual(self.state()['from'],'dev-abc1234')
  r=update('--rollback');self.assertEqual(r.returncode,0,r.stderr);self.assertEqual(os.readlink(lib/'current'),'dev-abc1234');self.assertTrue(up('v5.1.5'))
  listing=self.managed(opt/'nabiman-update','--list').stdout;self.assertIn('dev-abc1234 (current)',listing);self.assertIn('v5.1.2 (previous)',listing)
  # Between two releases the order still holds.
  r=update('--archive',self.build('v5.1.2'));self.assertEqual(r.returncode,0,r.stderr);r=update('--archive',self.build('v5.1.1'));self.assertNotEqual(r.returncode,0);self.assertIn('older than',r.stderr)
  # A restart command that reports failure (supervisorctl after a spawn error) is not the end: what answers decides.
  (opt/'update.conf').write_text(before.replace('--restart\n',"--restart; exit 7\n"))
  r=update('--archive',self.build('v5.3.0'));self.assertEqual(r.returncode,0,r.stdout+r.stderr);self.assertIn('the restart command failed',r.stdout);self.assertEqual(os.readlink(lib/'current'),'v5.3.0');self.assertTrue(up('v5.3.0'))
  r=update('--archive',self.build('v5.3.1-bad'),'--allow-downgrade');self.assertNotEqual(r.returncode,0);self.assertIn('rolled back to v5.3.0',r.stderr);self.assertEqual(os.readlink(lib/'current'),'v5.3.0');self.assertTrue(up('v5.3.0'))
  # Without a restart command nothing is downloaded or switched; a relative path in the file is refused.
  (opt/'update.conf').write_text(before.replace('RESTART_CMD=','#RESTART_CMD='))
  r=update('--archive',self.build('v5.4.0'));self.assertNotEqual(r.returncode,0);self.assertIn('no RESTART_CMD',r.stderr);self.assertEqual(os.readlink(lib/'current'),'v5.3.0')
  (opt/'update.conf').write_text(before.replace(f'LIB_DIR={lib}','LIB_DIR=releases'));r=update('--list');self.assertNotEqual(r.returncode,0);self.assertIn('must be absolute',r.stderr)
  # Everything it wrote is under the prefix (and the data was only read).
  self.assertEqual((list((self.dir/'home').iterdir()),(data/'users.json').read_text(),sorted(p.name for p in data.iterdir())),([],'["managed"]',['users.json']))
  self.assertEqual(sorted(p.name for p in state.iterdir()),['history.jsonl','lock','server.pid','snapshots','state.json'])
if __name__=='__main__':unittest.main()
