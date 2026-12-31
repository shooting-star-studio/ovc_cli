# ovc-ai: review Pull Request tự động

## Cấu hình
Tạo file `server/.env` (đã nằm trong `.gitignore`, đừng commit) rồi chạy `./dev.sh`. Sửa file thì khởi động lại.

| Biến | Ý nghĩa |
|---|---|
| `OVC_AI_PROVIDER` | `openai` (mặc định, chuẩn chat completions) hoặc `anthropic` (chuẩn messages) |
| `OVC_AI_MODEL` | tên model. Bắt buộc với `openai`; `anthropic` mặc định `claude-opus-5-6` |
| `OVC_AI_BASE_URL` | để trống = API chính hãng. `openai` thường cần đuôi `/v1`; `anthropic` thì không |
| `OVC_AI_API_KEY` | key. Server local (Ollama, LM Studio) không cần |

ovc-ai chỉ bật khi có model **và** có key hoặc base URL.

### Ví dụ
Ollama, code không rời máy:

```
OVC_AI_MODEL=qwen3:8b
OVC_AI_BASE_URL=http://localhost:11434/v1
```

OpenAI, OpenRouter và các dịch vụ tương thích:

```
OVC_AI_MODEL=<tên model>
OVC_AI_API_KEY=<key>
OVC_AI_BASE_URL=https://openrouter.ai/api/v1   # bỏ dòng này nếu dùng OpenAI
```

Claude:

```
OVC_AI_PROVIDER=anthropic
OVC_AI_API_KEY=<key>
```

## Model riêng cho từng repo
Chủ repo có thể dùng key và model của mình thay cho model mặc định của server: **Settings** → **ovc-ai** → khung **Model**.
1. Chọn chuẩn API (OpenAI hoặc Anthropic), nhập Base URL (để trống = API chính hãng) và API key.
2. Bấm **Load models** để lấy danh sách model từ nhà cung cấp rồi chọn, hoặc gõ thẳng tên model.
3. Bấm **Save model**. Key được mã hoá bằng `OVC_SECRETS_KEY` (server phải có biến này) và không bao giờ được trả lại. Đổi chuẩn API hoặc Base URL thì key cũ bị bỏ, phải nhập lại.

Có model riêng thì các biến `OVC_AI_*` ở trên không bắt buộc. Base URL trỏ vào địa chỉ nội bộ (localhost, 10.x, 192.168.x, 169.254.x…) bị chặn để chủ repo không gọi được vào mạng của server. Khi chạy local với Ollama, đặt `OVC_AI_ALLOW_PRIVATE_URLS=1`.

1. Vào repo → **Settings** → **ovc-ai** → **Turn on** (chỉ chủ repo; mặc định tắt).
2. Tạo PR: review tự chạy. PR có sẵn thì bấm **Review with ovc-ai** ở trang PR (cần quyền ghi).

## Cần biết
- Model phải hỗ trợ **tool calling**.
- Diff và các file model mở ra được gửi tới `OVC_AI_BASE_URL` hoặc nhà cung cấp. File `.env*`, `*.pem`, `*.key` và vài file credential bị giữ lại; secret viết thẳng trong code thì vẫn bị gửi.
- Ollama: cửa sổ ngữ cảnh mặc định có thể nhỏ, PR lớn sẽ bị cắt mà không báo. Tăng bằng `OLLAMA_CONTEXT_LENGTH=32768 ollama serve`.
- Model nhỏ chạy local chậm và hay sai hơn. Luôn kiểm tra lại trước khi sửa theo.
- Lỗi của review hiện ngay trên trang PR, chi tiết ở log server.
- Chưa có trong Helm chart: deploy lên Kubernetes cần thêm biến vào Secret `ovc-api` và mở NetworkPolicy.
