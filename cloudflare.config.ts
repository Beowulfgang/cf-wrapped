import { bindings, defineConfig } from "cf/config";

export default defineConfig({
	worker: {
		name: "cf-wrapped",
		compatibilityDate: "2026-08-23",
		entrypoint: "./src/index.ts",
		workersDev: false,
		observability: {
			enabled: false,
		},
		assets: {
			htmlHandling: "auto-trailing-slash",
			notFoundHandling: "404-page",
			runWorkerFirst: [
				"/api/*",
				"/w/*",
				"/oauth/*",
			],
		},
		domains: [
			"wrapped.andrewmealy.com",
		],
		env: {
			OAUTH_CLIENT_ID: bindings.text(""),
			LOGIN_ENABLED: bindings.text("false"),
			STATS: bindings.analyticsEngineDataset({
				name: "cf_wrapped_events",
			}),
			WRAPS: bindings.kv({
				id: "97e42a0a9b8d42bcaaa2c9c6475dca57",
			}),
			CREATE_LIMITER: bindings.rateLimit({
				namespace: "26112801",
				simple: {
					limit: 5,
					period: 60,
				},
			}),
			ASSETS: bindings.assets(),
		},
	},
});
