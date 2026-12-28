// Browser init script: a watch-only EIP-1193 wallet announced over EIP-6963.
// It exposes one public address, forwards reads to the app's own /api/rpc proxy and rejects every
// signing or sending method with EIP-1193 code 4001, so a journey can never sign or broadcast.
// Every request is recorded in window.__verifyWalletLog for the report.
(() => {
  const cfg = window.__VERIFY_WALLET_CONFIG__;
  if (!cfg) return;
  const log = [];
  window.__verifyWalletLog = log;
  const SIGNING = new Set([
    "eth_sendTransaction",
    "eth_sendRawTransaction",
    "eth_signTransaction",
    "eth_sign",
    "personal_sign",
    "eth_signTypedData",
    "eth_signTypedData_v3",
    "eth_signTypedData_v4",
    "wallet_sendCalls",
    "wallet_grantPermissions",
  ]);
  const listeners = new Map();
  const emit = (event, value) => {
    for (const fn of listeners.get(event) ?? []) fn(value);
  };
  let chainId = cfg.chainId;
  // As in a real extension, a site sees no account until it asks to connect. Otherwise the app connects by
  // itself on load, while the journey is still using the Connect popup.
  let connected = false;
  const hex = (n) => `0x${n.toString(16)}`;
  const rpcError = (code, message) => Object.assign(new Error(message), { code });

  const request = async ({ method, params }) => {
    const entry = { method, at: new Date().toISOString() };
    log.push(entry);
    if (SIGNING.has(method)) {
      entry.blocked = true;
      throw rpcError(4001, "verify-blueprint watch wallet never signs or sends");
    }
    switch (method) {
      case "eth_requestAccounts":
        connected = true;
        return [cfg.address];
      case "eth_accounts":
        return connected ? [cfg.address] : [];
      case "eth_chainId":
        return hex(chainId);
      case "net_version":
        return String(chainId);
      case "wallet_requestPermissions":
        connected = true;
        return [{ parentCapability: "eth_accounts" }];
      case "wallet_getPermissions":
        return connected ? [{ parentCapability: "eth_accounts" }] : [];
      case "wallet_revokePermissions":
        connected = false;
        return null;
      case "wallet_switchEthereumChain": {
        const next = Number.parseInt(params?.[0]?.chainId, 16);
        if (!cfg.chainIds.includes(next)) throw rpcError(4902, `chain ${next} not configured`);
        chainId = next;
        emit("chainChanged", hex(chainId));
        return null;
      }
      case "wallet_getCapabilities":
        return {};
      default: {
        const response = await fetch(`${window.location.origin}/api/rpc/${chainId}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method, params: params ?? [] }),
        });
        const body = await response.json().catch(() => ({}));
        if (body.error || !response.ok) {
          entry.error = body.error?.message ?? body.error ?? `HTTP ${response.status}`;
          throw rpcError(body.error?.code ?? -32603, String(entry.error));
        }
        return body.result;
      }
    }
  };

  const provider = {
    request,
    on(event, fn) {
      listeners.set(event, [...(listeners.get(event) ?? []), fn]);
      return provider;
    },
    removeListener(event, fn) {
      listeners.set(
        event,
        (listeners.get(event) ?? []).filter((f) => f !== fn),
      );
      return provider;
    },
  };

  const info = Object.freeze({
    uuid: "6f1c2a4e-8b1d-4c39-9a57-5f0e3d2b7c10",
    name: cfg.name,
    icon: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='6' fill='%23334155'/%3E%3Ccircle cx='16' cy='16' r='7' fill='none' stroke='white' stroke-width='3'/%3E%3C/svg%3E",
    rdns: "dev.verify-blueprint.watch",
  });
  const announce = () =>
    window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info, provider }) }));
  window.addEventListener("eip6963:requestProvider", announce);
  announce();
})();
