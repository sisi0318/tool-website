# Google Cloud Run（含 `*.cloud.run` 免费自定义短域名）部署指南

本项目已完成 Cloud Run 生产级容器化适配，采用**单容器零外部依赖方案**：

- **按需 Standalone 输出**：[next.config.mjs](../next.config.mjs) 仅在 `NEXT_OUTPUT_STANDALONE=true` 时启用 `output: 'standalone'`（不影响本地 Windows 开发与 Vercel 部署），并为全部版本化静态重资产目录补充 `Cache-Control: public, max-age=31536000, immutable`。
- **彻底解决 Cloud Run 32 MiB HTTP/1.1 响应上限**：
  1. 构建期通过 [scripts/precompress-wasm.mjs](../scripts/precompress-wasm.mjs) 对 `public/` 下的大体积 WASM / 模型资产（含 `duckdb-eh.wasm` 32.66 MB、`duckdb-mvp.wasm` 37.54 MB）自动生成 `.br`（Brotli）与 `.gz`（Gzip）预压缩文件，浏览器传输体积降至约 7–12 MB 且零运行时压缩 CPU 开销；
  2. 运行期由零依赖 [scripts/cloudrun-server.mjs](../scripts/cloudrun-server.mjs) 同时支持 **HTTP/1.1 与端到端 HTTP/2（`h2c`）**，开启 `--use-http2` 后彻底解除 32 MiB 响应上限，并自动承接 Next.js `standalone` 服务与 `SIGTERM` 优雅停机。

## 方式一：使用 `cloudbuild.yaml` 一键构建并部署（推荐，防低配构建 OOM）

```bash
# 1. 首次使用前确保已启用 Cloud Build、Artifact Registry 与 Cloud Run API
gcloud services enable cloudbuild.googleapis.com artifactregistry.googleapis.com run.googleapis.com

# 2. 首次创建镜像仓库（与 cloudbuild.yaml 中的 _REGION / _REPOSITORY 保持一致）
gcloud artifacts repositories create cloud-run-source-deploy \
  --repository-format=docker \
  --location=asia-east1

# 3. 使用 E2_HIGHCPU_8 机器构建镜像并自动部署到 Cloud Run（已内置 --use-http2）
gcloud builds submit --config cloudbuild.yaml
```

可通过 `--substitutions` 自定义服务名或区域，例如：

```bash
gcloud builds submit --config cloudbuild.yaml \
  --substitutions=_SERVICE_NAME=my-tools,_REGION=us-central1
```

## 方式二：本地 Docker 构建并推送部署

```bash
export PROJECT_ID="你的-gcp-project-id"
export REGION="asia-east1"
export IMAGE="${REGION}-docker.pkg.dev/${PROJECT_ID}/cloud-run-source-deploy/tool-website:latest"

docker build -t "$IMAGE" .
docker push "$IMAGE"

gcloud run deploy tool-website \
  --image "$IMAGE" \
  --region "$REGION" \
  --allow-unauthenticated \
  --port 8080 \
  --memory 1Gi \
  --cpu 1 \
  --min-instances 0 \
  --use-http2
```

## 绑定免费 `*.cloud.run` 自定义短域名

部署完成后，在 Google Cloud Console 打开 **Cloud Run → 选择 `tool-website` → Networking / Custom URLs（自定义网址）**，点击添加免费 `.cloud.run` 子域名（例如 `https://your-tools.cloud.run`），无需购买域名或配置 DNS，Google 自动签发并续期 HTTPS 证书。
