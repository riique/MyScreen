import { install } from "./bridge";

// A interface lê `window.myscreen` já no carregamento: a ponte vem antes dela.
void install().then(() => import("../renderer/main"));
