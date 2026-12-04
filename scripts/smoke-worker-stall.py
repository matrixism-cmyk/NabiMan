#!/usr/bin/env python3
"""A slow host tool must not stall or break other requests.

NOT IN CI YET: this fails until backend/src/containers.rs stops running `docker info`
on the HTTP worker (see below). Add it to the terminal-access-smoke job with that fix.

    NABIMAN_SMOKE_BINARY=backend/target/debug/nabiman-server python3 scripts/smoke-worker-stall.py

What it does: starts the server with a `docker` on PATH that takes 7 seconds, asks
GET /api/containers/available once (what every page load of the web interface asks),
and meanwhile opens 240 new connections that each send GET /healthz at once.

What must hold: every one of them is answered 200 within 2 seconds.

What happens today (2026-12-04, commit 3dd32b2, actix-http 3.22.1): about one connection
per worker's share is held for the whole 7 seconds and then answered
`408 Request Timeout` with an empty body, although its request was sent immediately.
- `check_docker()` / `run_docker()` call std::process::Command::output() inside async
  handlers, so the worker thread itself waits for docker (no deadline either). Every
  other request of that worker waits with it.
- actix-http computes a new connection's "request head" deadline from a clock it
  refreshes on that same worker every 500 ms. After a stall of 5 s or more the clock
  is that stale, the deadline is already over when the connection is first polled,
  and the dispatcher answers 408 before it reads the request.
This is how CI's browser smoke once failed with "Unexpected end of JSON input"
(run 47243534867, attempt 1): `docker info` took 5-7 s on a cold runner.

The fix belongs in the backend: run the docker commands off the worker with a deadline,
as dns.rs already does (`Command::new(..).output_off_thread(deadline::QUICK).await`,
bounded_command.rs), and look for other handlers that call Command::output() directly.
"""
import collections, json, os, pathlib, socket, subprocess, sys, tempfile, threading, time
from urllib.request import Request, urlopen

ROOT = pathlib.Path(__file__).resolve().parents[1]
BINARY = pathlib.Path(os.environ.get('NABIMAN_SMOKE_BINARY', ROOT / 'backend/target/debug/nabiman-server')).resolve()
STATIC = pathlib.Path(os.environ.get('NABIMAN_SMOKE_STATIC', ROOT / 'frontend/build')).resolve()
SLOW = 7.0; CONNECTIONS = 240; LIMIT = 2.0
PASSWORD = 'isolated-stall-password-123'

with tempfile.TemporaryDirectory(prefix='nabiman-stall-') as temporary:
    work = pathlib.Path(temporary); (work / 'data').mkdir(); (work / 'bin').mkdir()
    fake = work / 'bin/docker'; fake.write_text(f'#!/bin/sh\nsleep {SLOW}\nexit 1\n'); fake.chmod(0o755)
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0)); port = sock.getsockname()[1]
    # Nothing of the caller's NabiMan or tmux reaches the fixture.
    env = {'PATH': f'{work}/bin:' + os.environ['PATH'], 'HOME': str(work), 'NABIMAN_CONFIG': 'none', 'NABIMAN_DATA_DIR': str(work / 'data'),
           'NABIMAN_MEC_MODE': 'mock', 'NABIMAN_STATIC': str(STATIC), 'NABIMAN_PORT': str(port), 'NABIMAN_PASSWORD': PASSWORD,
           'NABIMAN_CLAUDE_SOCKET': str(work / 'claude.sock'), 'TMUX_TMPDIR': str(work)}
    log = (work / 'api.log').open('w')
    api = subprocess.Popen([str(BINARY)], env=env, cwd=work, stdout=log, stderr=log); log.close()
    base = f'http://127.0.0.1:{port}'
    try:
        token = None
        for _ in range(150):
            assert api.poll() is None, 'the fixture server exited:\n' + (work / 'api.log').read_text()[-1500:]
            try:
                request = Request(base + '/api/auth/login', json.dumps({'username': 'admin', 'password': PASSWORD}).encode(), {'Content-Type': 'application/json'})
                with urlopen(request, timeout=30) as response:
                    token = json.load(response)['data']['token']; break
            except OSError:
                time.sleep(.1)
        assert token, 'the fixture server did not start'

        def ask_for_containers():
            with urlopen(Request(base + '/api/containers/available', headers={'Authorization': 'Bearer ' + token}), timeout=60) as response:
                response.read()

        def new_connection(results):
            started = time.monotonic()
            try:
                with socket.create_connection(('127.0.0.1', port), 5) as stream:
                    stream.settimeout(30)
                    stream.sendall(f'GET /healthz HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n'.encode())
                    data = b''
                    while chunk := stream.recv(65536):
                        data += chunk
                head, _, body = data.partition(b'\r\n\r\n')
                results.append((head.split(b'\r\n')[0].decode(), len(body), time.monotonic() - started))
            except OSError as error:
                results.append((repr(error), 0, time.monotonic() - started))

        slow = threading.Thread(target=ask_for_containers); slow.start()
        time.sleep(.5)
        results, threads = [], []
        for _ in range(CONNECTIONS):
            thread = threading.Thread(target=new_connection, args=(results,)); thread.start(); threads.append(thread)
            time.sleep(SLOW / 300)
        for thread in threads:
            thread.join()
        slow.join()
    finally:
        api.terminate()
        try: api.wait(10)
        except subprocess.TimeoutExpired: api.kill(); api.wait(5)

answers = collections.Counter((status, size) for status, size, _ in results)
slowest = max(seconds for _, _, seconds in results)
print(f'{len(results)} new connections while `docker info` took {SLOW:.0f} s: slowest answer {slowest:.1f} s')
for (status, size), count in sorted(answers.items()):
    print(f'  {count:4d} x {status}, {size}-byte body')
bad = [r for r in results if not r[0].startswith('HTTP/1.1 200') or r[2] > LIMIT]
if bad:
    sys.exit(f'FAIL: {len(bad)} of {len(results)} connections were held up or refused while one request waited for docker')
print('PASS: a slow docker neither delays nor breaks other connections.')
