# 文件预警工作流 curl 说明

## 1. 调用示例

```bash
curl -X POST "http://127.0.0.1:8000/v1/apps/file_warning_from_api/run" \
  -H "Content-Type: application/json" \
  -d '{
    "inputs": {
      "file_api_url": "http://your-domain/api/v1/file-warning/files",
      "request_method": "POST",
      "token": "your_token",
      "request_body": {
        "biz_id": "12345",
        "biz_type": "project"
      },
      "download_dir": "E:/pro/knowledge-service/corpora/file_warning_demo/downloads",
      "parse_save_dir": "E:/pro/knowledge-service/corpora/file_warning_demo/parsed_results",
      "corpus_id": "file_warning_demo",
      "prompt": "请基于该批文件内容进行综合文件预警分析，并且只返回合法JSON。",
      "knowledge_base_url": "http://127.0.0.1:8011",
      "knowledge_api_key": "change-me",
      "knowledge_profile": "generic",
      "knowledge_task_type": "extract_facts",
      "knowledge_budget": 12000
    },
    "response_mode": "blocking"
  }'
```

## 2. 这条请求在做什么

这条请求调用 `file_warning_from_api` 工作流。

工作流执行顺序：

1. 调用 `file_api_url` 指向的业务 API
2. 从返回结果里的 `data.files` 读取多个文件链接
3. 批量下载文件到 `download_dir`
4. 批量解析文件并把结果保存到 `parse_save_dir`
5. 将解析结果目录注册到知识库
6. 用 `prompt` 发起一次综合分析
7. 返回最终 JSON 结果

## 3. inputs 字段说明

- `file_api_url`
  - 业务附件接口地址
  - 工作流会调用这个接口获取文件列表

- `request_method`
  - 调用业务附件接口时使用的 HTTP 方法
  - 当前示例是 `POST`

- `token`
  - 透传给业务附件接口的 Bearer Token
  - 最终会放到请求头 `Authorization: Bearer your_token`

- `request_body`
  - 调用业务附件接口时提交的 JSON 请求体
  - 这里示例传的是：
    - `biz_id`
    - `biz_type`

- `download_dir`
  - 原始文件下载目录
  - 多个文件会下载到这个目录下

- `parse_save_dir`
  - 文档解析结果保存目录
  - 每个文件会生成各自的解析结果目录

- `corpus_id`
  - 当前这批文件在知识库中的唯一标识
  - 建议每个业务对象使用不同的 `corpus_id`

- `prompt`
  - 知识库最终综合分析提示词
  - 用于告诉知识库“这批文件要怎么分析”

- `knowledge_base_url`
  - knowledge-service 服务地址
  - 例如 `http://127.0.0.1:8011`

- `knowledge_api_key`
  - knowledge-service 鉴权 key
  - 如果服务端开启了鉴权，需要传正确值

- `knowledge_profile`
  - 知识库分析使用的 profile
  - 当前示例是 `generic`

- `knowledge_task_type`
  - 知识库分析任务类型
  - 当前示例使用 `extract_facts`

- `knowledge_budget`
  - 知识库分析预算参数
  - 当前示例是 `12000`

## 4. 业务附件接口的返回要求

工作流要求 `file_api_url` 返回 JSON，并且文件数组必须放在：

```json
data.files
```

返回示例：

```json
{
  "code": 0,
  "message": "success",
  "data": {
    "files": [
      {
        "file_id": "f001",
        "file_name": "立项批复.pdf",
        "url": "https://file.example.com/static/xxx.pdf"
      },
      {
        "file_id": "f002",
        "file_name": "实施方案.pdf",
        "url": "https://file.example.com/static/yyy.pdf"
      }
    ]
  }
}
```

最少需要：

- `data.files[].file_name`
- `data.files[].url`

建议保留：

- `data.files[].file_id`

## 5. response_mode 说明

- `blocking`
  - 同步等待整个工作流完成后再返回最终结果
  - 适合调试和后端联调

如果后续需要流式返回，可以改成对应的流式调用方式。

## 6. 注意事项

- `file_api_url` 返回的文件地址必须可直接下载
- 多文件会被作为一个批次进行综合分析，不是逐个单独分析
- `download_dir` 和 `parse_save_dir` 最好按业务对象隔离，避免不同任务互相覆盖
- `knowledge-service` 必须先启动，否则知识库注册和分析步骤会失败
