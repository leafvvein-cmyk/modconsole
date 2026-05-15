from mod.core.utils import render_template


async def run(node_input: dict, config: dict) -> dict:
    template = str(config.get("template", ""))
    return {"text": render_template(template, node_input)}
