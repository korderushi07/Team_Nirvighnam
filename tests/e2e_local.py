"""Developer test: runs the WHOLE system without Docker (local Postgres + Redis + subprocesses)
and checks every fault end-to-end with the offline mock LLM. Not needed for the hackathon demo.

Run from the project root:   python tests/e2e_local.py
Needs: postgres + redis-server installed locally (Linux), pip install -r agent/requirements.txt
"""
import os
import shutil
import signal
import subprocess
import sys
import threading
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
T = "/tmp/tn"
PG_BIN = "/usr/lib/postgresql/16/bin"
PGPORT, REDISPORT, PROVPORT, SHOPPORT = 54329, 63799, 19000, 18000

# ---- settings must be in the environment BEFORE the agent modules are imported
os.environ.update({
    "DATABASE_URL_RO": f"postgresql://agent_ro:agent_ro@127.0.0.1:{PGPORT}/shop",
    "REDIS_URL": f"redis://127.0.0.1:{REDISPORT}/0",
    "SHOP_URL": f"http://127.0.0.1:{SHOPPORT}", "PROVIDER_URL": f"http://127.0.0.1:{PROVPORT}",
    "CONFIG_DIR": f"{T}/config", "STATE_DIR": f"{T}/state", "LLM_PROVIDER": "mock",
    "VERIFY_WINDOW_S": "8", "CANARY_INTERVAL_S": "2", "CANARY_TICKET_TIMEOUT_S": "6", "FAIL_THRESHOLD": "2",
    "APPROVAL_TIMEOUT_S": "60",
})
sys.path[:0] = [os.path.join(ROOT, "agent"), os.path.join(ROOT, "chaos")]


class LocalInfra:
    """Same interface as DockerInfra, but for local processes (with a docker-like restart policy)."""

    def __init__(self, specs):
        self.specs, self.procs, self.paused, self.restarts = specs, {}, set(), {k: 0 for k in specs}
        self._stopping = False
        os.makedirs(f"{T}/logs", exist_ok=True)

    def start(self, svc):
        cmd, env, cwd = self.specs[svc]
        log = open(f"{T}/logs/{svc}.log", "a")
        self.procs[svc] = subprocess.Popen(cmd, env={**os.environ, **env}, cwd=cwd, stdout=log, stderr=subprocess.STDOUT)

    def start_all(self):
        for s in self.specs:
            self.start(s)
        threading.Thread(target=self._supervise, daemon=True).start()

    def _supervise(self):
        while not self._stopping:
            time.sleep(1)
            for svc, p in list(self.procs.items()):
                if p.poll() is not None and not self._stopping and svc not in getattr(self, "_restarting", set()):
                    self.restarts[svc] += 1
                    self.start(svc)

    def status(self):
        out = {}
        for svc, p in self.procs.items():
            state = "paused" if svc in self.paused else ("running" if p.poll() is None else "restarting")
            out[svc] = {"state": state, "restarts": self.restarts[svc]}
        return out

    def clear_logs(self):
        for svc in self.specs:
            open(f"{T}/logs/{svc}.log", "w").close()

    def logs(self, svc, tail=40, since=None):
        with open(f"{T}/logs/{svc}.log") as f:
            return "".join(f.readlines()[-tail:])

    def restart(self, svc):
        self._restarting = getattr(self, "_restarting", set()) | {svc}
        p = self.procs[svc]
        if svc in self.paused:
            os.kill(p.pid, signal.SIGCONT)
            self.paused.discard(svc)
        if p.poll() is None:
            p.kill()
            p.wait()
        self.restarts[svc] += 1
        self.start(svc)
        self._restarting.discard(svc)

    def pause(self, svc):
        os.kill(self.procs[svc].pid, signal.SIGSTOP)
        self.paused.add(svc)

    def unpause(self, svc):
        if svc in self.paused:
            os.kill(self.procs[svc].pid, signal.SIGCONT)
            self.paused.discard(svc)

    def stop_all(self):
        self._stopping = True
        for svc, p in self.procs.items():
            if svc in self.paused:
                os.kill(p.pid, signal.SIGCONT)
            p.kill()


def sh(cmd, **kw):
    return subprocess.run(cmd, shell=True, check=True, capture_output=True, text=True, **kw)


def start_backing_services():
    shutil.rmtree(T, ignore_errors=True)
    os.makedirs(f"{T}/state", exist_ok=True)
    os.chmod(T, 0o777)
    shutil.copytree(f"{ROOT}/config", f"{T}/config")
    # local worker config points at the local provider
    import json
    for p in (f"{T}/config/worker.json", f"{T}/config/history/worker.v1.json"):
        c = json.load(open(p))
        c["provider_url"] = f"http://127.0.0.1:{PROVPORT}"
        json.dump(c, open(p, "w"), indent=2)
    sh(f"su postgres -c '{PG_BIN}/initdb -D {T}/pg -U shop --auth=trust'")
    sh(f"su postgres -c \"{PG_BIN}/pg_ctl -D {T}/pg -o '-p {PGPORT} -k {T}' -l {T}/pg.log -w start\"")
    sh(f"psql -h 127.0.0.1 -p {PGPORT} -U shop -d postgres -c 'CREATE DATABASE shop'")
    sh(f"psql -h 127.0.0.1 -p {PGPORT} -U shop -d shop -f {ROOT}/db/init.sql")
    subprocess.Popen(["redis-server", "--port", str(REDISPORT), "--save", "", "--appendonly", "no"],
                     stdout=open(f"{T}/redis.log", "w"), stderr=subprocess.STDOUT)
    time.sleep(1)


def stop_backing_services():
    subprocess.run(f"su postgres -c \"{PG_BIN}/pg_ctl -D {T}/pg -m immediate stop\"", shell=True, capture_output=True)
    subprocess.run("pkill -f 'redis-server.*63799'", shell=True)


def make_specs():
    base = {"DATABASE_URL": f"postgresql://shop:shop@127.0.0.1:{PGPORT}/shop", "REDIS_URL": os.environ["REDIS_URL"]}
    py = sys.executable
    return {
        "provider": ([py, "-m", "uvicorn", "app:app", "--port", str(PROVPORT), "--log-level", "warning"], base, f"{ROOT}/provider"),
        "shop": ([py, "-m", "uvicorn", "app:app", "--port", str(SHOPPORT), "--no-access-log"], base, f"{ROOT}/shop"),
        "worker": ([py, "-u", "worker.py"], {**base, "CONFIG_PATH": f"{T}/config/worker.json"}, f"{ROOT}/worker"),
    }


def wait_for(cond, timeout, step=0.5):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            if cond():
                return True
        except Exception:  # noqa: BLE001
            pass
        time.sleep(step)
    return False


def main():
    import redis
    import requests

    import faults
    from events import EventLog
    from llm import make_llm
    from loop import Healer
    from monitor import Canary, Monitor
    import settings as S

    start_backing_services()
    infra = LocalInfra(make_specs())
    infra.start_all()
    try:
        assert wait_for(lambda: requests.get(f"http://127.0.0.1:{SHOPPORT}/health", timeout=1).ok, 20), "shop did not start"
        r = redis.Redis.from_url(os.environ["REDIS_URL"], decode_responses=True)
        events = EventLog(f"{T}/state/events.jsonl")
        canary = Canary(S.SHOP_URL, S.CANARY_TICKET_TIMEOUT_S)
        monitor = Monitor(canary, S.CANARY_INTERVAL_S)
        healer = Healer(infra, r, make_llm(), events, monitor, canary)
        healer.start()
        import uvicorn
        from api import create_app
        threading.Thread(target=lambda: uvicorn.run(create_app(healer), port=18100, log_level="error"), daemon=True).start()
        chaos = faults.ChaosEnv(infra, S.SHOP_URL, f"postgresql://shop:shop@127.0.0.1:{PGPORT}/shop",
                                os.environ["REDIS_URL"], os.environ["CONFIG_DIR"])
        assert wait_for(monitor.last_ok, 30), "canary never became healthy"
        print("system healthy, starting fault tests\n")

        expect = {"poison_order": "partial", "provider_freeze": "recovered", "bad_deploy": "recovered", "db_readonly": "escalated"}
        results = {}
        for fault, want in expect.items():
            print(f"=== {fault} (expect {want}) ===")
            faults.reset(chaos)
            infra.clear_logs()
            healer.reset()
            assert wait_for(lambda: monitor.last_ok() and not healer.busy, 40), "did not become healthy after reset"
            t0 = time.time()
            print("inject:", faults.inject(chaos, fault)["detail"])
            ok = wait_for(lambda: healer.incidents and healer.incidents[-1]["status"] != "investigating", 150, 1)
            inc = healer.incidents[-1] if healer.incidents else None
            got = inc["status"] if inc else "no incident"
            print(f"result: {got}  ({time.time() - t0:.0f}s from injection)  -> {'PASS' if got == want else 'FAIL'}")
            results[fault] = got == want
            if inc and inc["brief"]:
                print(inc["brief"], "\n")

        # approval mode: the same poison fault must wait for a human click
        print("=== approval mode (poison_order) ===")
        faults.reset(chaos)
        infra.clear_logs()
        healer.reset()
        healer.set_mode("approval")
        assert wait_for(lambda: monitor.last_ok() and not healer.busy, 40)
        faults.inject(chaos, "poison_order")
        got_pending = wait_for(lambda: healer.state()["approvals"], 90, 1)
        print("approval requested:", got_pending)
        if got_pending:
            healer.decide_approval(healer.state()["approvals"][0]["id"], True)
        wait_for(lambda: healer.incidents[-1]["status"] != "investigating", 120, 1)
        results["approval_mode"] = got_pending and healer.incidents[-1]["status"] == "partial"
        print("approval flow:", "PASS" if results["approval_mode"] else "FAIL", healer.incidents[-1]["status"])

        # shadow mode: nothing may change
        print("\n=== shadow mode (provider_freeze) ===")
        faults.reset(chaos)
        infra.clear_logs()
        healer.reset()
        healer.set_mode("shadow")
        assert wait_for(lambda: monitor.last_ok() and not healer.busy, 40)
        faults.inject(chaos, "provider_freeze")
        wait_for(lambda: healer.incidents and healer.incidents[-1]["status"] != "investigating", 120, 1)
        inc = healer.incidents[-1]
        results["shadow_mode"] = inc["status"] == "escalated" and not inc["mutations"] and infra.status()["provider"]["state"] == "paused"
        print("shadow flow:", "PASS" if results["shadow_mode"] else "FAIL", inc["status"], "mutations:", len(inc["mutations"]))

        # the control API the dashboard uses
        api = "http://127.0.0.1:18100"
        st = requests.get(api + "/state", timeout=5).json()
        evs = requests.get(api + "/events?after=0", timeout=5).json()
        incs = requests.get(api + "/incidents", timeout=5).json()
        brief = requests.get(f"{api}/incidents/{incs[-1]['id']}", timeout=5).json() if incs else {}
        results["control_api"] = bool(st["mode"]) and len(evs) > 0 and "brief" in brief
        print("control API:", "PASS" if results["control_api"] else "FAIL")

        print("\nSUMMARY:", results)
        sys.exit(0 if all(results.values()) else 1)
    finally:
        infra.stop_all()
        stop_backing_services()


if __name__ == "__main__":
    main()
