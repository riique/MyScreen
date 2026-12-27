import { useCallback, useEffect, useRef, useState } from "react";
import type { UpdateStatus } from "@shared/ipc";
import { isUpdateRequired } from "@shared/updateGate";
import { ThemeBackdrop } from "./components/ThemeBackdrop";
import { MOBILE } from "./lib/device";
import { Home } from "./pages/Home";
import { RoomScreen } from "./pages/RoomScreen";

type View = { name: "home" } | { name: "room"; id: string };

/**
 * Duas telas: a home (criar, entrar, recentes) e a sala (lobby → chamada).
 * Um deep link `myscreen://room/<id>` leva direto à sala — exceto quando há
 * atualização obrigatória pendente.
 */
export function App() {
  const [view, setView] = useState<View>({ name: "home" });
  const [update, setUpdate] = useState<UpdateStatus>({ state: "idle" });
  const [version, setVersion] = useState("");
  const [minVersion, setMinVersion] = useState<string | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;

  const updateRequired = isUpdateRequired(update, version, minVersion);
  const updateRequiredRef = useRef(updateRequired);
  updateRequiredRef.current = updateRequired;

  const goRoom = useCallback((id: string) => {
    if (updateRequiredRef.current) return;
    const current = viewRef.current;
    if (current.name === "room") {
      if (current.id === id) return;
      if (!window.confirm(`Sair da sala atual e entrar em "${id}"?`)) return;
    }
    setView({ name: "room", id });
  }, []);

  useEffect(() => {
    let alive = true;
    let gotLiveUpdate = false;
    let latestUpdate: UpdateStatus = { state: "idle" };
    let resolvedVersion = "";
    let resolvedMinVersion: string | null = null;

    const offStatus = window.myscreen.updates.onStatus((status) => {
      gotLiveUpdate = true;
      latestUpdate = status;
      setUpdate(status);
      if (resolvedVersion) {
        updateRequiredRef.current = isUpdateRequired(status, resolvedVersion, resolvedMinVersion);
      }
    });

    void Promise.allSettled([
      window.myscreen.app.info(),
      window.myscreen.updates.status(),
      window.myscreen.api.desktopInfo(),
    ]).then(([infoRes, statusRes, desktopRes]) => {
      if (!alive) return;
      if (infoRes.status === "fulfilled") {
        resolvedVersion = infoRes.value.version;
        setVersion(resolvedVersion);
      }
      const initialUpdate =
        !gotLiveUpdate && statusRes.status === "fulfilled" ? statusRes.value : latestUpdate;
      if (!gotLiveUpdate && statusRes.status === "fulfilled") {
        setUpdate(initialUpdate);
      }
      if (desktopRes.status === "fulfilled" && desktopRes.value.ok) {
        resolvedMinVersion = desktopRes.value.data.minVersion;
        setMinVersion(resolvedMinVersion);
      }

      const required = isUpdateRequired(initialUpdate, resolvedVersion, resolvedMinVersion);
      updateRequiredRef.current = required;
      if (required) return;

      void window.myscreen.app.consumePendingRoom().then((id) => {
        if (alive && id) goRoom(id);
      });
    });

    return () => {
      alive = false;
      offStatus();
    };
  }, [goRoom]);

  useEffect(() => window.myscreen.app.onNavigate(goRoom), [goRoom]);

  return (
    <>
      <ThemeBackdrop calm={MOBILE && view.name === "room"} />
      {view.name === "room" ? (
        <RoomScreen key={view.id} roomId={view.id} onLeave={() => setView({ name: "home" })} />
      ) : (
        <Home
          onEnterRoom={goRoom}
          update={update}
          version={version}
          minVersion={minVersion}
          updateRequired={updateRequired}
        />
      )}
    </>
  );
}
