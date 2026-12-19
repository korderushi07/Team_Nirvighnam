"""Chaos control API (used by the dashboard's 'Break something' buttons)."""
import os

from fastapi import FastAPI, HTTPException

import faults
from infra import DockerInfra

E = os.environ.get
env = faults.ChaosEnv(
    infra=DockerInfra({"shop": E("C_SHOP", "tn-shop"), "worker": E("C_WORKER", "tn-worker"),
                       "provider": E("C_PROVIDER", "tn-provider")}),
    shop_url=E("SHOP_URL", "http://shop:8000"),
    admin_db_url=E("DATABASE_ADMIN_URL", "postgresql://shop:shop@db:5432/shop"),
    redis_url=E("REDIS_URL", "redis://redis:6379/0"),
    config_dir=E("CONFIG_DIR", "/config"),
)
app = FastAPI(title="Chaos controller")


@app.get("/faults")
def list_faults():
    return faults.FAULTS


@app.post("/inject/random")
def inject_random(seed: int | None = None):
    return faults.inject_random(env, seed)


@app.post("/inject/{name}")
def inject(name: str):
    if name not in faults.FAULTS:
        raise HTTPException(404, "unknown fault")
    try:
        return faults.inject(env, name)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(500, f"{type(e).__name__}: {e}")


@app.post("/reset")
def reset():
    try:
        return faults.reset(env)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(500, f"{type(e).__name__}: {e}")
