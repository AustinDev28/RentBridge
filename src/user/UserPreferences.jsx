import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { getCurrentUser } from "./userAuthService.js";
import { refreshAccountSession } from "../auth/api.js";

const UserPreferencesContext = createContext(null);

export function UserPreferencesProvider({ children }) {
  const [user, setUserState] = useState(() => import.meta.env.DEV ? getCurrentUser() : null);
  const [theme, setThemeState] = useState("light");

  const setUser = useCallback((nextUser) => {
    setUserState(nextUser);
  }, []);

  const setTheme = useCallback(() => setThemeState("light"), []);

  useEffect(() => {
    let active = true;
    refreshAccountSession().then((result) => {
      if (active && result.account?.role === "user") setUserState(result.account);
      if (active && result.account?.role === "agent") setUserState(null);
      if (active && !result.account && ["UNAUTHENTICATED", "EMAIL_NOT_VERIFIED"].includes(result.error)) setUserState(null);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.userTheme = theme;
  }, [theme]);

  const value = useMemo(() => ({ user, setUser, theme, setTheme }), [user, setUser, theme, setTheme]);
  return <UserPreferencesContext.Provider value={value}>{children}</UserPreferencesContext.Provider>;
}

export function useUserPreferences() {
  const value = useContext(UserPreferencesContext);
  if (!value) throw new Error("useUserPreferences must be used inside UserPreferencesProvider");
  return value;
}
