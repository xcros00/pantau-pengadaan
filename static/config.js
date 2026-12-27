(function () {
  const host = location.hostname;
  const local = host === "localhost" || host === "127.0.0.1" || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
  function rootPath() {
    const path = location.pathname;
    const marker = path.indexOf("/hp");
    if (marker >= 0 && (path.length === marker + 3 || path.charAt(marker + 3) === "/")) {
      return path.slice(0, marker + 1);
    }
    return path.endsWith("/") ? path : path.replace(/\/[^/]*$/, "/");
  }
  const root = rootPath();
  const apiBase = local ? "" : "https://ubzscfqwqdoeuvudhjze.supabase.co/functions/v1/api";

  window.Pantau = {
    local,
    root,
    apiBase,
    page(name) {
      if (name === "hp") return root + "hp/";
      if (name === "desktop") return root + "?desktop=1";
      return root;
    },
    asset(name) {
      return root + String(name || "").replace(/^\//, "");
    },
    url(path) {
      const value = String(path || "");
      if (local) return value;
      if (value.startsWith("/api/")) return apiBase + value.slice(4);
      if (value.startsWith("/uploads/") || value.startsWith("/branding/")) return apiBase + value;
      return value;
    },
    token() {
      return localStorage.getItem("pantau_token") || "";
    },
    setToken(value) {
      if (value) localStorage.setItem("pantau_token", value);
      else localStorage.removeItem("pantau_token");
    },
    headers(extra) {
      const headers = Object.assign({}, extra || {});
      if (!local) {
        const token = this.token();
        if (token) headers.Authorization = "Bearer " + token;
      }
      return headers;
    },
    fileUrl(name) {
      const file = encodeURIComponent(name || "");
      if (local) return "/uploads/" + file;
      const token = this.token();
      return apiBase + "/uploads/" + file + (token ? "?access_token=" + encodeURIComponent(token) : "");
    },
    logoUrl(url) {
      if (!url) return "";
      if (local) return url;
      return apiBase + "/branding/logo?v=" + Date.now();
    },
    async download(path) {
      const response = await fetch(this.url(path), {
        credentials: local ? "same-origin" : "omit",
        headers: this.headers(),
      });
      if (!response.ok) throw new Error("Unduhan gagal");
      const blob = await response.blob();
      const disposition = response.headers.get("Content-Disposition") || "";
      const starred = disposition.match(/filename\*=UTF-8''([^;]+)/i);
      const plain = disposition.match(/filename="([^"]+)"/i);
      const filename = decodeURIComponent((starred && starred[1]) || (plain && plain[1]) || "laporan");
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(link.href);
    },
    async openFile(path) {
      const response = await fetch(this.url(path), {
        credentials: local ? "same-origin" : "omit",
        headers: this.headers(),
      });
      if (!response.ok) throw new Error("Berkas tidak dapat dibuka");
      const blob = await response.blob();
      window.open(URL.createObjectURL(blob), "_blank", "noopener");
    },
  };
})();
