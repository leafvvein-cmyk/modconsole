# 工作流 JSON 导入规则

本文档用于手工编写可导入 MOD 工作流管理平台的工作流 JSON。当前导入入口支持的是平台内部 `WorkflowDefinition` 结构，不是 Dify 原始 DSL。

## 1. 顶层结构

一个可导入工作流建议包含以下字段：

```json
{
  "id": "demo_workflow",
  "name": "示例工作流",
  "input_schema": {
    "required": ["query"],
    "properties": {
      "query": {
        "type": "string",
        "description": "用户输入"
      }
    }
  },
  "nodes": [],
  "output": {},
  "stream": {
    "mode": "output_only"
  }
}
```

字段规则：

- `id`：工作流标识，建议只使用小写英文、数字、下划线、短横线，例如 `contract_review_flow`。导入时如果重复，后端会自动生成唯一 ID。
- `name`：工作流名称，可以使用中文。
- `input_schema`：运行工作流时需要的输入字段说明。当前后端主要校验 `required` 中的字段是否传入。
- `nodes`：节点数组，工作流逻辑都在这里。
- `output`：最终返回字段映射。
- `stream`：流式输出设置，建议保留 `{ "mode": "output_only" }`。

## 2. 输入字段规则

`input_schema` 推荐写法：

```json
{
  "required": ["query", "token"],
  "properties": {
    "query": { "type": "string", "description": "用户问题" },
    "token": { "type": "string", "description": "接口令牌" },
    "regionCode": { "type": "integer", "description": "区域编码" }
  }
}
```

注意：

- `required` 里的字段运行时不能为空。
- `properties` 的类型建议使用 `string`、`number`、`integer`、`boolean`、`object`、`array`。
- 上传文件不需要放入 `input_schema`，节点里可以直接引用 `files`。

## 3. 节点通用结构

每个节点都使用统一结构：

```json
{
  "id": "node_id",
  "type": "template",
  "name": "节点名称",
  "depends_on": ["start"],
  "inputs": {
    "query": "nodes.start.query"
  },
  "config": {}
}
```

字段规则：

- `id`：节点唯一标识，不能重复。建议只用英文、数字、下划线，例如 `compose_prompt`。
- `type`：节点类型，必须是平台支持的节点类型。
- `name`：节点展示名称。
- `depends_on`：前置节点 ID 数组。画布连线也会维护这个关系。
- `inputs`：节点入参映射，可以写固定值，也可以引用上下文路径。
- `config`：节点配置，不同节点类型不同。
- `run_if`：可选，满足条件才执行该节点。

导入校验会拒绝：

- 重复节点 ID。
- 平台不支持的节点类型。
- `depends_on` 指向不存在的节点。

还要人工避免：

- 环形依赖，例如 A 依赖 B，B 又依赖 A。
- 节点 ID 包含点号、空格等不方便引用的字符。

## 4. 连线 edges 规则

当前工作流支持 `edges` 字段，用于显式表达画布连线和条件分支。后端保存或导入时会根据 `edges` 自动同步每个节点的 `depends_on`。

推荐写法：

```json
{
  "edges": [
    {
      "id": "start->compose_prompt",
      "source": "start",
      "target": "compose_prompt"
    },
    {
      "id": "check_topic:true->answer_output",
      "source": "check_topic",
      "target": "answer_output",
      "source_handle": "true",
      "condition": {
        "ref": "nodes.check_topic.matched",
        "equals": true
      }
    }
  ]
}
```

字段说明：
- `source`：起点节点 ID。
- `target`：终点节点 ID。
- `source_handle`：可选，用于区分条件节点的不同出口。
- `target_handle`：可选，用于后续扩展多入口。
- `condition`：可选，连线条件。条件不满足时，目标节点会跳过。
- `label`：可选，连线展示名称。
- `data`：可选，前端或后续扩展数据。

兼容规则：
- 如果 JSON 没有 `edges`，系统会继续使用节点里的 `depends_on`。
- 如果 JSON 同时有 `edges` 和 `depends_on`，以后端编译后的 `edges` 为准，并重新生成 `depends_on`。
- 条件分支建议写在 `edges.condition`，不要全部堆在节点 `run_if` 里。

## 5. 引用路径规则

`inputs`、`output` 和部分配置中可以引用工作流上下文。只要字符串以这些根路径开头，就会被当成引用：

- `inputs.xxx`：运行输入。
- `files`：上传文件列表。
- `files.0.path`：第一个文件路径。
- `nodes.node_id.xxx`：某个节点的输出。
- `meta.xxx`：运行元信息。
- `outputs.xxx`：已有最终输出。

示例：

```json
{
  "query": "inputs.query",
  "files": "files",
  "prompt": "nodes.compose_prompt.text",
  "llm_text": "nodes.llm_analysis.choices.0.message.content"
}
```

注意：如果一个普通字符串刚好写成 `inputs.xxx` 或 `nodes.xxx`，系统会当成引用路径处理。

## 6. 条件执行 run_if

节点可增加 `run_if`，不满足时节点会被跳过。

```json
{
  "run_if": {
    "ref": "nodes.check_topic.matched",
    "equals": true
  }
}
```

支持：

- `equals`
- `not_equals`
- `exists`

示例：

```json
{ "ref": "nodes.check.matched", "equals": true }
{ "ref": "nodes.http_result.body.data", "exists": true }
{ "ref": "inputs.mode", "not_equals": "debug" }
```

## 7. 支持的节点类型

### start

开始节点。一般作为第一个节点，把工作流输入写入上下文。

```json
{
  "id": "start",
  "type": "start",
  "name": "开始",
  "depends_on": [],
  "inputs": {
    "query": "inputs.query",
    "files": "files"
  },
  "config": {}
}
```

输出：原样返回 `inputs` 中映射后的内容。

### template

模板节点，用输入渲染文本。

```json
{
  "id": "compose_prompt",
  "type": "template",
  "name": "生成提示词",
  "depends_on": ["start"],
  "inputs": {
    "query": "nodes.start.query"
  },
  "config": {
    "template": "请分析以下内容：{{query}}"
  }
}
```

输出：

```json
{ "text": "渲染后的文本" }
```

模板里的 `{{query}}` 使用的是当前节点 `inputs` 里的字段名，不是全局路径。

### llm

大模型节点。

```json
{
  "id": "llm_analysis",
  "type": "llm",
  "name": "大模型分析",
  "depends_on": ["compose_prompt"],
  "inputs": {
    "prompt": "nodes.compose_prompt.text"
  },
  "config": {
    "system_prompt": "你是业务分析助手，请严格按要求输出。",
    "model": "gpt-4o-mini",
    "temperature": 0.2,
    "stream": true,
    "fallback_to_mock": true
  }
}
```

常用配置：

- `system_prompt`
- `model`
- `temperature`
- `stream`
- `profile`
- `base_url`
- `api_key`
- `timeout`
- `fallback_to_mock`
- `stream_to_output`

常用输出引用：

```json
"nodes.llm_analysis.choices.0.message.content"
```

### condition

条件判断节点。

```json
{
  "id": "check_topic",
  "type": "condition",
  "name": "判断是否匹配",
  "depends_on": ["start"],
  "inputs": {
    "actual": "nodes.start.query"
  },
  "config": {
    "operator": "contains_any",
    "value": ["施工", "进度", "验收"]
  }
}
```

支持的 `operator`：

- `equals`
- `not_equals`
- `contains`
- `not_contains`
- `contains_any`
- `in`
- `not_in`
- `exists`
- `not_exists`
- `gt`
- `gte`
- `lt`
- `lte`

输出包含：

```json
{
  "actual": "实际值",
  "expected": "期望值",
  "operator": "contains_any",
  "matched": true
}
```

### plugin

插件节点，用于调用已注册插件。

```json
{
  "id": "parse_result",
  "type": "plugin",
  "name": "解析模型结果",
  "depends_on": ["llm_analysis"],
  "inputs": {
    "response": "nodes.llm_analysis"
  },
  "config": {
    "plugin_name": "complaint_parser_plugin",
    "plugin_config": {
      "keys": ["priority", "issue_type", "need_ticket"]
    }
  }
}
```

当前可用插件名以系统插件目录为准，常见包括：

- `complaint_parser_plugin`
- `funds_compliance_filter_plugin`
- `gaobiao_project_filter_plugin`
- `patrol_clock_filter_plugin`
- `survey_design_filter_plugin`
- `time_node_filter_plugin`
- `batch_download_files_plugin`
- `download_file_plugin`
- `knowledge_service_plugin`

### http

HTTP 请求节点。

```json
{
  "id": "fetch_project",
  "type": "http",
  "name": "查询项目",
  "depends_on": ["start"],
  "inputs": {
    "project_id": "nodes.start.project_id",
    "auth_token": "nodes.start.token"
  },
  "config": {
    "url": "https://example.com/api/project",
    "method": "GET",
    "params": {
      "id": "nodes.start.project_id"
    },
    "timeout": 30
  }
}
```

常用配置：

- `url`
- `method`
- `headers`
- `auth_token`
- `params`
- `body_type`：`json`、`none`、`empty`、`raw_binary`
- `json` / `body`
- `timeout`
- `verify`

输出包含：

- `status_code`
- `headers`
- `body`
- `text`
- `url`

### code

内置代码节点。

```json
{
  "id": "parse_json",
  "type": "code",
  "name": "解析 JSON 文本",
  "depends_on": ["llm_analysis"],
  "inputs": {
    "text": "nodes.llm_analysis.choices.0.message.content"
  },
  "config": {
    "action": "parse_json_text"
  }
}
```

支持的 `action`：

- `read_json_file`
- `parse_json_text`
- `ensure_navigation_candidates`
- `keyword_topic_classify`

如果不传 `action`，会做基础整理，返回 `query`、`project_id`、`scene`、`file_names`。

### select

选择第一个可用结果。

```json
{
  "id": "choose_result",
  "type": "select",
  "name": "选择结果",
  "depends_on": ["node_a", "node_b"],
  "inputs": {
    "candidates": ["nodes.node_a.result", "nodes.node_b.result"]
  },
  "config": {
    "default": "暂无结果"
  }
}
```

输出：

```json
{ "result": "第一个可用值" }
```

### output

输出节点。

```json
{
  "id": "final_output",
  "type": "output",
  "name": "输出",
  "depends_on": ["llm_analysis"],
  "inputs": {
    "result": {
      "answer": "nodes.llm_analysis.choices.0.message.content"
    }
  },
  "config": {}
}
```

输出：

```json
{
  "result": {
    "answer": "模型内容"
  }
}
```

### document_parse

单文件解析节点。

```json
{
  "id": "parse_document",
  "type": "document_parse",
  "name": "解析文件",
  "depends_on": ["start"],
  "inputs": {
    "file": "files.0"
  },
  "config": {
    "base_url": "http://172.16.123.205:8004",
    "enable_ocr": true,
    "enable_tables": false,
    "include_doc_json": false
  }
}
```

### batch_document_parse

批量文件解析节点。

```json
{
  "id": "batch_parse",
  "type": "batch_document_parse",
  "name": "批量解析文件",
  "depends_on": ["start"],
  "inputs": {
    "files": "files"
  },
  "config": {
    "save_dir": ".runtime/file_warning_parsed_results"
  }
}
```

### file_warning_prepare

文件预警准备节点，用于生成知识库相关目录。

```json
{
  "id": "prepare",
  "type": "file_warning_prepare",
  "name": "文件预警准备",
  "depends_on": ["start"],
  "inputs": {
    "files": "files",
    "request_body": "inputs"
  },
  "config": {
    "storage_root": "E:/pro/knowledge-service/corpora"
  }
}
```

## 8. 最小可导入示例

```json
{
  "id": "demo_echo_workflow",
  "name": "演示：原样返回",
  "input_schema": {
    "required": ["query"],
    "properties": {
      "query": {
        "type": "string",
        "description": "用户输入"
      }
    }
  },
  "nodes": [
    {
      "id": "start",
      "type": "start",
      "name": "开始",
      "depends_on": [],
      "inputs": {
        "query": "inputs.query",
        "files": "files"
      },
      "config": {}
    },
    {
      "id": "final_output",
      "type": "output",
      "name": "输出",
      "depends_on": ["start"],
      "inputs": {
        "result": {
          "query": "nodes.start.query"
        }
      },
      "config": {}
    }
  ],
  "output": {
    "result": "nodes.final_output.result"
  },
  "stream": {
    "mode": "output_only"
  }
}
```

## 9. 推荐制作流程

1. 先写 `id`、`name`、`input_schema`。
2. 必须放一个 `start` 节点。
3. 每增加一个节点，先确定它的前置节点，写入 `depends_on`。
4. 节点之间传值只通过 `inputs` 引用上游输出。
5. 最后放一个 `output` 节点。
6. 顶层 `output` 只引用最终输出节点的数据。
7. 导入前检查节点 ID 是否重复、依赖是否存在、是否有环。

## 10. 常见错误

- `depends_on` 写了不存在的节点 ID。
- 节点类型拼错，例如写成 `LLM`，正确是 `llm`。
- `nodes.xxx` 引用了不存在的节点或字段，运行时会得到 `null`。
- `template` 中写了 `{{inputs.query}}`，但模板节点实际只认识本节点 `inputs` 里的字段，应该先把 `query` 映射进节点，再写 `{{query}}`。
- 顶层 `output` 没有引用最终节点，导致接口返回空对象。
- 节点之间形成环形依赖，导入可能成功，但运行会失败。

## 11. 复杂逻辑扩展规则

### 节点异常策略

普通节点可以增加以下字段，用于控制重试、失败处理和超时：

```json
{
  "id": "parse_json",
  "type": "code",
  "name": "解析 JSON",
  "depends_on": ["llm_analysis"],
  "inputs": {
    "text": "nodes.llm_analysis.choices.0.message.content"
  },
  "config": {
    "action": "parse_json_text"
  },
  "retry": {
    "max_attempts": 2,
    "interval_seconds": 1
  },
  "on_error": "continue",
  "timeout_seconds": 30
}
```

字段说明：
- `retry.max_attempts`：最大尝试次数，最小为 1。
- `retry.interval_seconds`：失败后的重试间隔秒数。
- `timeout_seconds`：单次节点执行超时时间，空值或 0 表示不单独限制。
- `on_error`：失败处理策略，支持 `stop`、`skip`、`continue`。

策略含义：
- `stop`：默认策略，节点失败后整个工作流失败。
- `skip`：记录错误并跳过当前节点，依赖该节点的必需后续节点也会被跳过。
- `continue`：记录错误但继续执行后续节点，后续节点可以读取 `nodes.node_id.error`、`nodes.node_id.failed`。

### sub_workflow 子工作流节点

`sub_workflow` 用于在当前工作流中调用另一个已注册工作流，适合把复杂流程拆成多个可复用模块。

```json
{
  "id": "run_review_flow",
  "type": "sub_workflow",
  "name": "调用审查子流程",
  "depends_on": ["start"],
  "inputs": {
    "inputs": {
      "query": "nodes.start.query"
    },
    "meta": {
      "source": "main_workflow"
    }
  },
  "config": {
    "workflow_id": "review_child_workflow"
  }
}
```

常用输出引用：
- `nodes.run_review_flow.result`
- `nodes.run_review_flow.outputs`
- `nodes.run_review_flow.status`
- `nodes.run_review_flow.traces`

### foreach 循环批处理节点

`foreach` 用于遍历数组，并对每个元素调用同一个子工作流。当前不建议直接使用无限制 `while`，循环必须有清晰输入数组和最大次数。

```json
{
  "id": "review_each_file",
  "type": "foreach",
  "name": "逐项审查文件",
  "depends_on": ["parse_files"],
  "inputs": {
    "items": "nodes.parse_files.items",
    "base_inputs": {
      "query": "nodes.start.query"
    }
  },
  "config": {
    "workflow_id": "single_file_review",
    "item_key": "file",
    "index_key": "index",
    "max_iterations": 20,
    "continue_on_error": true
  }
}
```

运行时每一项会生成子工作流输入：

```json
{
  "query": "来自 base_inputs 的固定字段",
  "file": "当前数组元素",
  "index": 0
}
```

常用输出引用：
- `nodes.review_each_file.items`
- `nodes.review_each_file.count`
- `nodes.review_each_file.errors`
- `nodes.review_each_file.truncated`

### 校验接口

前端或导入工具可以先调用：

```text
POST /v1/workflows/validate
```

请求体就是完整工作流 JSON。后端会编译 `edges`、同步 `depends_on`，并校验节点 ID、节点类型、依赖关系和环形依赖。
