from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from app.services.tenant import get_tenant_db
from app.db_errors import handle_db_error

router = APIRouter(prefix="/sync", tags=["sync"])

# ---- Registry: entity -> (table, cols, row_to_dict) ----
# table name and cols are from OUR code, never from user input.
# entity from user is only used as a dict key lookup. If not found -> 404.

def _accounts_row_to_dict(r: dict) -> dict:
    return {
        "id": r["id"], "name": r["name"],
        "address": r["address"], "mobile": r["mobile"], "whatsapp": r["whatsapp"],
        "email": r["email"], "aadhar": r["aadhar"], "gstin": r["gstin"],
        "pan": r["pan"], "openingBalance": str(r["opening_balance"]),
        "openingBalanceType": r["opening_balance_type"],
    }

_ACCOUNTS_COLS = ["id", "name", "address", "mobile", "whatsapp",
                  "email", "aadhar", "gstin", "pan",
                  "opening_balance", "opening_balance_type"]

ENTITY_CONFIG = {
    "accounts": {
        "table": "accounts",
        "cols": _ACCOUNTS_COLS,
        "row_to_dict": _accounts_row_to_dict,
    },
    # "items": {"table": "items", "cols": [...], "row_to_dict": ...},
}

def _get_config(entity: str):
    cfg = ENTITY_CONFIG.get(entity)
    if cfg is None:
        from fastapi import HTTPException
        raise HTTPException(404, f"Unknown entity: {entity}")
    return cfg



@router.get("/listMutations")
def list_mutations(
    entity: str,
    since_id: int | None = None,
    entityKey: int | None = None,
    db=Depends(get_tenant_db),
):
    _get_config(entity)  # validate only, Query-1 does not need table
    eng, _, storenumber,_ = db

    conditions = ["m.storenumber = :sn", "m.entity = :en"]
    params: dict = {"sn": storenumber, "en": entity}

    if since_id is not None:
        conditions.append("m.id > :since")
        params["since"] = since_id
    if entityKey is not None:
        conditions.append("m.entity_key = :ek")
        params["ek"] = entityKey

    where_sql = "WHERE " + " AND ".join(conditions)

    try:
        with eng.connect() as conn:
            rows = conn.execute(
                text(f"""
                    SELECT * FROM (
                        SELECT DISTINCT ON (m.entity_key)
                            m.id, m.entity_key, m.action
                        FROM mutations m
                        {where_sql}
                        ORDER BY m.entity_key, m.id DESC
                    ) latest
                    ORDER BY id
                """),
                params,
            ).fetchall()
            return  [ {"id": dict(r._mapping)["id"], 
                      "entityKey": dict(r._mapping)["entity_key"], 
                      "action": dict(r._mapping)["action"]}  
                      for r in rows
                    ]
    except SQLAlchemyError as e:
        handle_db_error(e)


# entityKey not specified : Get all mutated accounts since mutationid since_id
# entityKey specified: Get specified mutated account since mutationid since_id
@router.get("/mutatedData")
def list_delta(
    entity: str,
    since_id: int = 0,
    entityKey: int | None = None,
    db=Depends(get_tenant_db),
):
    cfg = _get_config(entity)
    table = cfg["table"]
    cols = cfg["cols"]
    row_to_dict = cfg["row_to_dict"]
    eng, _, storenumber,_ = db

    conditions = [
        "m.entity = :en",
        "m.storenumber = :sn",
        "m.id > :since",
    ]
    params: dict = {"sn": storenumber, "en": entity, "since": since_id}

    if entityKey is not None:
        conditions.append("m.entity_key = :ek")
        params["ek"] = entityKey

    where_sql = "WHERE " + " AND ".join(conditions)
    cols_sql = ", ".join(f"a.{c} AS {c}" for c in cols)

    try:
        with eng.connect() as conn:
            rows = conn.execute(
                text(f"""
                    SELECT * FROM (
                        SELECT DISTINCT ON (m.entity_key)
                            m.id AS mutation_id,
                            m.entity_key AS entity_key,
                            m.action AS action,
                            {cols_sql}
                        FROM mutations m
                        LEFT JOIN {table} a
                          ON a.id = m.entity_key
                         AND a.storenumber = m.storenumber
                        {where_sql}
                        ORDER BY m.entity_key, m.id DESC
                    ) latest
                    ORDER BY mutation_id
                """),
                params,
            ).fetchall()

            delta = []
            for r in rows:
                d = dict(r._mapping)
                if d["action"] == "delete" or d.get("id") is None:
                    delta.append({"id": d["entity_key"], "action": "delete"})
                else:
                    delta.append(row_to_dict(d))

            last_id = rows[-1]._mapping["mutation_id"] if rows else since_id
            return {"delta": delta, "lastMutationId": last_id}
    except SQLAlchemyError as e:
        handle_db_error(e)

@router.get("/allData")
def list_all(
    entity: str,
    db=Depends(get_tenant_db),
):
    cfg = _get_config(entity)
    table = cfg["table"]
    cols = cfg["cols"]
    row_to_dict = cfg["row_to_dict"]
    eng, _, storenumber,_ = db

    cols_sql = ", ".join(cols)

    try:
        with eng.connect() as conn:
            rows = conn.execute(
                text(f"SELECT {cols_sql} FROM {table} WHERE storenumber = :sn ORDER BY id"),
                {"sn": storenumber},
            ).fetchall()

            last_id = conn.execute(
                text("SELECT COALESCE(MAX(id), 0) FROM mutations WHERE entity = :en AND storenumber = :sn"),
                {"en": entity, "sn": storenumber},
            ).scalar()

            return {"rows": [row_to_dict(dict(r._mapping)) for r in rows],
                    "lastMutationId": last_id}
    except SQLAlchemyError as e:
        handle_db_error(e)

