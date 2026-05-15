from mod.nodes.batch_document_parse_node import run as run_batch_document_parse_node
from mod.nodes.code_node import run as run_code_node
from mod.nodes.condition_node import run as run_condition_node
from mod.nodes.document_parse_node import run as run_document_parse_node
from mod.nodes.file_warning_prepare_node import run as run_file_warning_prepare_node
from mod.nodes.foreach_node import run as run_foreach_node
from mod.nodes.http_node import run as run_http_node
from mod.nodes.llm_node import run as run_llm_node
from mod.nodes.llm_node import stream as stream_llm_node
from mod.nodes.memory_node import run as run_memory_node
from mod.nodes.output_node import run as run_output_node
from mod.nodes.output_node import stream as stream_output_node
from mod.nodes.plugin_node import run as run_plugin_node
from mod.nodes.select_node import run as run_select_node
from mod.nodes.start_node import run as run_start_node
from mod.nodes.sub_workflow_node import run as run_sub_workflow_node
from mod.nodes.template_node import run as run_template_node


NODE_REGISTRY = {
    "start": run_start_node,
    "batch_document_parse": run_batch_document_parse_node,
    "code": run_code_node,
    "document_parse": run_document_parse_node,
    "file_warning_prepare": run_file_warning_prepare_node,
    "http": run_http_node,
    "template": run_template_node,
    "condition": run_condition_node,
    "foreach": run_foreach_node,
    "llm": run_llm_node,
    "memory": run_memory_node,
    "plugin": run_plugin_node,
    "select": run_select_node,
    "sub_workflow": run_sub_workflow_node,
    "output": run_output_node,
}

NODE_STREAM_REGISTRY = {
    "llm": stream_llm_node,
    "output": stream_output_node,
}


def list_node_types() -> list[str]:
    return sorted(NODE_REGISTRY.keys())


def get_node_runner(node_type: str):
    try:
        return NODE_REGISTRY[node_type]
    except KeyError as exc:
        raise ValueError(f"unsupported node type: {node_type}") from exc


def get_node_streamer(node_type: str):
    return NODE_STREAM_REGISTRY.get(node_type)
