import { describe, expect, it } from "bun:test";
import {
  isLocalHostname,
  normalizeServerUrl,
  useNetworkStore,
} from "./network.store";

describe("NetworkStore local-first routing", () => {
  it("normalizes server URLs consistently", () => {
    expect(normalizeServerUrl("192.168.1.50:3000/")).toBe("http://192.168.1.50:3000");
    expect(normalizeServerUrl("https://vault.example.com///")).toBe("https://vault.example.com");
    expect(isLocalHostname("192.168.1.10")).toBe(true);
    expect(isLocalHostname("10.0.0.5")).toBe(true);
    expect(isLocalHostname("172.16.0.2")).toBe(true);
    expect(isLocalHostname("vault.example.com")).toBe(false);
  });

  it("prioritizes LAN when local endpoint responds healthy", async () => {
    useNetworkStore.setState({
      localUrl: "http://192.168.1.88:3000",
      remoteUrl: "https://vault.example.com",
      activeUrl: "http://192.168.1.88:3000",
      mode: "probing",
    });

    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("http://192.168.1.88:3000")) {
        return new Response(
          JSON.stringify({ success: true, data: { server_id: "srv-home-1" } }),
          { status: 200 }
        );
      }
      throw new Error("Should not hit remote when LAN succeeds");
    }) as typeof fetch;

    const mode = await useNetworkStore.getState().probeBestEndpoint(mockFetch);
    expect(mode).toBe("local");
    expect(useNetworkStore.getState().activeUrl).toBe("http://192.168.1.88:3000");
    expect(useNetworkStore.getState().serverId).toBe("srv-home-1");
  });

  it("falls back to Internet URL when LAN is unreachable", async () => {
    useNetworkStore.setState({
      localUrl: "http://192.168.1.88:3000",
      remoteUrl: "https://vault.example.com",
      activeUrl: "http://192.168.1.88:3000",
      mode: "probing",
    });

    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("http://192.168.1.88:3000")) {
        throw new Error("ECONNREFUSED");
      }
      return new Response(
        JSON.stringify({ success: true, data: { server_id: "srv-home-1" } }),
        { status: 200 }
      );
    }) as typeof fetch;

    const mode = await useNetworkStore.getState().probeBestEndpoint(mockFetch);
    expect(mode).toBe("remote");
    expect(useNetworkStore.getState().activeUrl).toBe("https://vault.example.com");
  });

  it("switches to remote immediately on failoverToRemote", () => {
    useNetworkStore.setState({
      localUrl: "http://192.168.1.88:3000",
      remoteUrl: "https://vault.example.com",
      activeUrl: "http://192.168.1.88:3000",
      mode: "local",
    });

    const switched = useNetworkStore.getState().failoverToRemote();
    expect(switched).toBe(true);
    expect(useNetworkStore.getState().mode).toBe("remote");
    expect(useNetworkStore.getState().activeUrl).toBe("https://vault.example.com");
  });
});
