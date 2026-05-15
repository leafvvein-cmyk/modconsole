from __future__ import annotations

from typing import Any

from mod.registries.plugin_registry import run_plugin


async def run(node_input: dict[str, Any], config: dict[str, Any]) -> dict[str, Any]:
    plugin_name = config.get("plugin_name") or config.get("name")
    if not plugin_name:
        raise ValueError("plugin node requires config.plugin_name")

    plugin_config = config.get("plugin_config")
    if plugin_config is None:
        plugin_config = {
            key: value
            for key, value in config.items()
            if key not in {"plugin_name", "name"}
        }

    return await run_plugin(str(plugin_name), node_input, plugin_config)
