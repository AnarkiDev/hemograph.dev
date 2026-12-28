# Hemograph interface

Use the project’s Anarki Design skill for every UI change. Run `npm ci` in this directory to restore the pinned design package. Read `.agents/skills/anarki-design/SKILL.md` and `node_modules/@anarkidev/design/kit/AGENTS.md` before editing. Inspect the corresponding catalog entries, desktop and mobile references, and walkthroughs. Ask for approval before adding any pattern missing from the kit.

- `/` follows `hemograph_page`. Use product_header with product_mark, the shared sticky modifier, Docs link and compact agent_header command. Map the hero to split_wordmark and product_intro. The expandable_viewport contains icon_tabs, performance_indicator and inline_selector. The benchmark_panel uses benchmark_controls, inverse_controls, comparison_metrics, comparison_bars and technical_disclosure. Keep chart_workspace and product_footer. Preserve simulated series, recorded benchmark data, accessible controls and reduced motion.
- `/docs/` follows `docs_page`. Use agent_header with product_mark, a-nav, Docs and Benchmarks links and one compact secondary command, api_intro for chapters and copyable code, shared buttons for copy actions and api_schema with details for troubleshooting. The header prompt reads the guide’s agent-prompt snippet.

Run `npm test` before release. Include new UI sources in `check:design`. Compare both routes at 320, 375, 768 and 1440 pixels. Test focus, keyboard, reduced motion and failure states. After deployment, run `node verify-assets.mjs --live` and `sh sdk/check-install.sh`. Keep release archives immutable.
