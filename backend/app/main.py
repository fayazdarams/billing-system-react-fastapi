from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.database import test_connection
from app.routers.auth import router as auth_router
from app.erp.routers.sync import router as sync_router
from app.erp.routers.user_modules import router as userModules_router
from app.erp.routers.accounts import router as accounts_router
from app.erp.routers.settings.options import router as options_router
from app.erp.routers.settings.changePassword import router as changePassword_router
from app.erp.routers.settings.ContactInfo import router as contactInfo_router
from app.erp.routers.settings.keyConfiguration import router as keyConfiguration_router
from app.erp.routers.settings.feedback import router as feedback_router
from app.erp.routers.admin.users import  router as users_router
from fastapi.staticfiles import StaticFiles
from app.erp.routers.admin.display_messages import  router as display_messages_router
from app.services.storage import UPLOAD_DIR, UPLOAD_URL_PREFIX



app = FastAPI(title="Billing API")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],   # for now allow all, after you have frontend URL, we will lock it down
    allow_origin_regex="https://.*\.vercel\.app",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth_router)
app.include_router(sync_router)
app.include_router(userModules_router)
app.include_router(accounts_router)
app.include_router(options_router)
app.include_router(changePassword_router)
app.include_router(contactInfo_router)
app.include_router(keyConfiguration_router)
app.include_router(feedback_router)
app.include_router(users_router)
app.include_router(display_messages_router)

UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
app.mount(UPLOAD_URL_PREFIX, StaticFiles(directory=UPLOAD_DIR), name="uploads")

@app.get("/")
def root():
    return {"message": "Billing API is running"}

@app.get("/db-test")
def db_test():
    return {
        "status": "connected",
        "database": test_connection()  # should return "billing_auth"
    }