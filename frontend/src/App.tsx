/* App.tsx */

import { useCallback, useEffect, useState, useRef } from "react";
import LoginCard, { type LoggedInUser } from "./components/credentials/LoginCard";
import MainApp from "./components/MainApp";
import Toast from "./components/shared/Toast";
import { getJson, postJson, getApiErrorMessage, getApiErrorStatus } from "./lib/api";
import { applyMenuPosition, applyFontFamily, applyFontSize, applyScreenTime, resetAppearance } from "./lib/appearance";

import "./App.css";

import { syncAccounts, clearAccountsCache } from "./lib/cache/accountsCache";
import { syncUserModules, clearUserModulesCache } from "./lib/cache/userModulesCache";
import type { ToastItem, ToastVariant } from "./types";

let toastId = 0;

export default function App() {
  const [toast, setToast] = useState<ToastItem | null>(null);
  const [isOffline, setIsOffline] = useState(() => !navigator.onLine);
  const lastFocusedRef = useRef<HTMLElement | null>(null);
  // --- Login / Auto-login (added, rest untouched) ---
  const [user, setUser] = useState<LoggedInUser | null>(null);
  const [checking, setChecking] = useState(true);
  const [bkdbDown, setbkdbDown] = useState(false); //bkdbDown - Backend or database is down
  const [screenMins, setScreenMins] = useState<number | null>(() => {
    const v = Number(document.documentElement.dataset.screenTime);
    return v > 0 ? v : null;
  });

  // Auto-login: on app load, ask backend if HttpOnly cookie is still valid

  function endSession() {
    clearUserModulesCache();
    clearAccountsCache();
    resetAppearance();
    applyScreenTime(null);
    setUser(null);
  }

  async function handleLoginSuccess(loggedInUser: LoggedInUser) {
    syncAccounts().catch(() => {});
    try {
      const [, appearance] = await Promise.all([syncUserModules(), getJson("/options/appearance").catch(() => null)]);
      if (appearance) {
        const a = (
          appearance as {
            appearance: { menuPosition: string; fontSize: string; fontFamily: string; screenTime: string };
          }
        ).appearance;
        applyFontFamily(a.fontFamily);
        applyFontSize(a.fontSize);
        applyMenuPosition(a.menuPosition);
        applyScreenTime(a.screenTime);
      }
      setUser(loggedInUser);
    } catch (e) {
      showToast(getApiErrorMessage(e), "error");
      handleLogout();
    }
  }

  async function handleLogout() {
    await postJson("/logout", {}).catch(() => {});
    endSession();
  }

  useEffect(() => {
    getJson("/me")
      .then((data) => handleLoginSuccess(data as LoggedInUser))
      .catch((error) => {
        endSession();
        if (getApiErrorStatus(error) === 401) setbkdbDown(false);
        else {
          showToast("BackEnd / Database is unavailable. Please try again.", "error");
          setbkdbDown(true);
        }
      })
      .finally(() => setChecking(false));
  }, []);

  useEffect(() => {
    const update = () => {
      const offline = !navigator.onLine;
      if (offline) {
        const active = document.activeElement;
        if (active?.tagName === "INPUT") {
          lastFocusedRef.current = active as HTMLElement;
        }
      }
      setIsOffline(offline);
    };
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  // Restore focus when back online
  useEffect(() => {
    if (!isOffline) {
      if (lastFocusedRef.current) {
        lastFocusedRef.current.focus();
      } else {
        const modalForm = document.querySelector(".modal-dialog form");
        const form = modalForm ?? document.querySelector("form");
        form?.querySelector<HTMLElement>("input:not([disabled]), select, textarea")?.focus();
      }
      lastFocusedRef.current = null;
    }
  }, [isOffline]);

  useEffect(() => {
    const onChange = (e: Event) => setScreenMins((e as CustomEvent<number | null>).detail);
    window.addEventListener("screen-time", onChange);
    return () => window.removeEventListener("screen-time", onChange);
  }, []);

  const showToast = useCallback((message: string, variant: ToastVariant) => {
    toastId += 1;
    setToast({ id: toastId, message, variant });
  }, []);

  const closeToast = useCallback(() => setToast(null), []);

  return (
    <div data-safe-area-inset-root className="app-shell">
      <main className="app" inert={isOffline ? true : undefined}>
        {/*}
        <p className="app-eyebrow">Billing System</p>
        <h1 className="app-heading">Welcome back</h1>
        <p className="app-subheading">Sign in to manage billing, stores and accounts.</p>
        */}

        {checking ? (
          <div className="app-loading">
            <div className="app-spinner" />
            <p>Loading...</p>
          </div>
        ) : bkdbDown ? (
          <div className="app-retry-wrap">
            <button className="app-retry-btn" onClick={() => window.location.reload()}>
              Retry
            </button>
          </div>
        ) : user ? (
          <MainApp
            storeName={user.storeName}
            username={user.username}
            onLogout={handleLogout}
            onToast={showToast}
            onSessionExpired={() => {
              endSession();
            }}
          />
        ) : (
          <LoginCard onToast={showToast} onLoginSuccess={handleLoginSuccess} />
        )}
      </main>

      <Toast toast={toast} onClose={closeToast} />
      {isOffline && (
        <div className="offline-overlay" role="alert">
          <div className="offline-box">
            <h2 className="offline-title">No internet Connection?</h2>
            <p className="offline-text">Please connect. we'll be right here.</p>
          </div>
        </div>
      )}
    </div>
  );
}
