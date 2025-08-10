// Registratie van de service worker
export function register() {
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker
        .register("/service-worker.js")
        .catch((err) => console.log("Service worker registratie faalde:", err));
    });
  }
}
