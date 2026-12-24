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

  useEffect(() => {
    void window.myscreen.app.info().then((i) => setVersion(i.version));
    void window.myscreen.updates.status().then(setUpdate);
    void window.myscreen.api.desktopInfo().then((r) => {
      if (r.ok) setMinVersion(r.data.minVersion);
    });
    return window.myscreen.updates.onStatus(setUpdate);
  }, []);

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
    void window.myscreen.app.consumePendingRoom().then((id) => {
      if (id) goRoom(id);
    });
    return window.myscreen.app.onNavigate(goRoom);
  }, [goRoom]);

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
