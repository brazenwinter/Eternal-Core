// Runs before Steam's web chat starts (steamcommunity.com/chat, hidden: see steam_chat_web.rs).
// On sign-in the page tells Steam which presence to show, «online» by default. Aster only reads and writes
// messages there, so that one message is never sent: friends see no change, and a Steam opened later
// keeps the presence the player chose. Whoever reads the page checks the mark first.
(() => {
    if (window !== window.top || location.origin !== "https://steamcommunity.com") return;
    let app;
    Object.defineProperty(window, "g_FriendsUIApp", {
        configurable: true,
        get: () => app,
        set: value => {
            app = value;
            // The app names itself at the start of its constructor: its stores exist right after it.
            queueMicrotask(() => {
                try {
                    const unannounced = () => true;
                    Object.defineProperty(value.FriendStore, "SendPersonaStateToServer",
                        { configurable: true, writable: true, value: unannounced });
                    window.__asterUnannounced = value.FriendStore.SendPersonaStateToServer === unannounced;
                } catch { window.__asterUnannounced = false; }
            });
        },
    });
})();
