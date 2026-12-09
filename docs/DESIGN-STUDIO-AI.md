# Shared artwork AI runtime

Design Studio and Body Studio use the existing server-side OpenAI image adapter. `artwork-ai.ts` is the standalone entry point; it reuses provider routing, output normalization and bounded request concurrency. Only an authenticated owner's explicitly selected artwork and reference bytes may cross this boundary. Body photographs are ineligible.

Draft, Standard and Premium select provider quality. Existing model configuration is preserved. No request automatically retries, switches providers or raises quality. Every external request needs an explicit artist action; references require consent. Prompts, assets, credentials and raw provider errors are never logged.

Application spending restrictions are retired. Runtime capabilities, generation and segmentation do not read or reserve a budget, estimate costs, request monetary approval or enforce a pricing expiry. Legacy `MONTHLY_AI_BUDGET_USD`, `AI_BUDGET_WARNING_USD`, `BODY_STUDIO_*_MAX_COST_USD` and `BODY_STUDIO_AI_PRICE_VALID_UNTIL` settings do not authorize or block artwork requests. Manage spending in the OpenAI account/project.

The original budget tables, migration and historical accounting code remain preserved for historical inspection. Old cost configuration and activation documents describe the prior release and must not be used as current request prerequisites. The retired Body Studio budget endpoint returns HTTP 410. No historical rows or tables are deleted.

The standalone helper records request identifiers for 24 hours in the single Windows application process, including ambiguous failed requests. It rejects repeated identifiers and permits one active request per owner, sharing the existing bounded attempt limit. Restart clears this in-memory duplicate cache; persistence callers must also protect saved revisions and use unique explicit request identifiers. Automated provider checks use mocked transport and fixture pixels only.
