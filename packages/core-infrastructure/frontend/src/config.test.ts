import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import type { Config } from "./index.js";

const originalFetch = globalThis.fetch;
const originalCanisterId = process.env.CANISTER_ID_BACKEND;
const originalBaseUrl = process.env.BASE_URL;
const originalConsoleError = console.error;

let moduleCounter = 0;

async function importFreshConfig(): Promise<typeof import("./config.js")> {
	moduleCounter += 1;
	const url = new URL(`./config.js?case=${moduleCounter}`, import.meta.url);
	return import(url.href) as Promise<typeof import("./config.js")>;
}

function mockEnvJson(payload: unknown): void {
	globalThis.fetch = (async () =>
		({
			json: async () => payload,
		}) as Response) as typeof fetch;
}

function restoreEnv(): void {
	globalThis.fetch = originalFetch;
	console.error = originalConsoleError;
	if (originalCanisterId === undefined) {
		delete process.env.CANISTER_ID_BACKEND;
	} else {
		process.env.CANISTER_ID_BACKEND = originalCanisterId;
	}
	if (originalBaseUrl === undefined) {
		delete process.env.BASE_URL;
	} else {
		process.env.BASE_URL = originalBaseUrl;
	}
}

void describe("loadConfig and getCachedConfig", () => {
	afterEach(() => {
		restoreEnv();
	});

	it("falls back to CANISTER_ID_BACKEND when env.json has empty backend_canister_id", async () => {
		process.env.CANISTER_ID_BACKEND = "ryjl3-tyaaa-aaaaa-aaaba-cai";
		mockEnvJson({
			backend_host: "http://127.0.0.1:4943",
			backend_canister_id: "",
			project_id: "proj-123",
			ii_derivation_origin: "https://example.com",
			storage_gateway_url: "https://storage.example.com",
		});

		const { getCachedConfig, loadConfig } = await importFreshConfig();
		assert.equal(getCachedConfig(), null);

		const config = await loadConfig();
		assert.deepEqual(config, {
			backend_host: "http://127.0.0.1:4943",
			backend_canister_id: "ryjl3-tyaaa-aaaaa-aaaba-cai",
			storage_gateway_url: "https://storage.example.com",
			bucket_name: "default-bucket",
			project_id: "proj-123",
			ii_derivation_origin: "https://example.com",
		});
		assert.equal(getCachedConfig(), config);
	});

	it("falls back to CANISTER_ID_BACKEND for literal 'undefined' and whitespace-only values", async () => {
		process.env.CANISTER_ID_BACKEND = "rrkah-fqaaa-aaaaa-aaaaq-cai";

		for (const placeholder of ["undefined", "   "]) {
			mockEnvJson({
				backend_host: "undefined",
				backend_canister_id: placeholder,
				project_id: "undefined",
				ii_derivation_origin: "undefined",
				storage_gateway_url: "undefined",
			});

			const { loadConfig } = await importFreshConfig();
			const config = await loadConfig();
			assert.equal(config.backend_canister_id, "rrkah-fqaaa-aaaaa-aaaaq-cai");
			assert.equal(config.backend_host, undefined);
			assert.equal(config.storage_gateway_url, "nogateway");
			assert.equal(config.project_id, "0000000-0000-0000-0000-00000000000");
			assert.equal(config.ii_derivation_origin, undefined);
		}
	});

	it("throws and leaves cache empty when env.json and CANISTER_ID_BACKEND are both unset", async () => {
		console.error = () => {};

		for (const envValue of [undefined, "", "undefined"]) {
			if (envValue === undefined) {
				delete process.env.CANISTER_ID_BACKEND;
			} else {
				process.env.CANISTER_ID_BACKEND = envValue;
			}
			mockEnvJson({
				backend_canister_id: "",
			});

			const { getCachedConfig, loadConfig } = await importFreshConfig();
			await assert.rejects(loadConfig(), /CANISTER_ID_BACKEND is not set/);
			assert.equal(getCachedConfig(), null);
		}
	});

	it("prefers env.json backend_canister_id and normalizes empty optional fields", async () => {
		process.env.CANISTER_ID_BACKEND = "env-canister-id";
		mockEnvJson({
			backend_host: "",
			backend_canister_id: "json-canister-id",
			project_id: "",
			ii_derivation_origin: "",
			storage_gateway_url: "",
		});

		const { loadConfig } = await importFreshConfig();
		const config = await loadConfig();
		assert.deepEqual(config, {
			backend_host: undefined,
			backend_canister_id: "json-canister-id",
			storage_gateway_url: "nogateway",
			bucket_name: "default-bucket",
			project_id: "0000000-0000-0000-0000-00000000000",
			ii_derivation_origin: undefined,
		});
	});

	it("falls back to CANISTER_ID_BACKEND when fetch fails, or throws if unset", async () => {
		console.error = () => {};
		globalThis.fetch = (async () => {
			throw new Error("network failure");
		}) as typeof fetch;

		process.env.CANISTER_ID_BACKEND = "fallback-canister-id";
		const { loadConfig: loadWithFallback } = await importFreshConfig();
		const fallback = await loadWithFallback();
		assert.equal(fallback.backend_canister_id, "fallback-canister-id");

		process.env.CANISTER_ID_BACKEND = "";
		const { loadConfig: loadWithoutFallback } = await importFreshConfig();
		await assert.rejects(
			loadWithoutFallback(),
			/CANISTER_ID_BACKEND is not set/,
		);
	});

	it("re-exports getCachedConfig from the package root barrel", async () => {
		process.env.CANISTER_ID_BACKEND = "barrel-canister-id";
		mockEnvJson({
			backend_canister_id: "",
		});

		const barrel = await import("./index.js");
		assert.equal(typeof barrel.getCachedConfig, "function");
		assert.equal(barrel.getCachedConfig(), null);

		const loaded: Config = await barrel.loadConfig();
		assert.equal(loaded.backend_canister_id, "barrel-canister-id");
		assert.equal(barrel.getCachedConfig(), loaded);
	});
});
