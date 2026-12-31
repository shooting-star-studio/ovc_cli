# ovc-ai: review Pull Request tự động

## Cấu hình
Tạo file `server/.env` (đã nằm trong `.gitignore`, đừng commit) rồi chạy `./dev.sh`. Sửa file thì khởi động lại.

| Biến | Ý nghĩa |
|---|---|
| `OVC_AI_PROVIDER` | `openai` (mặc định, chuẩn chat completions), `anthropic` (chuẩn messages) hoặc `gemini` |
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

## Dùng
Vào repo → **Settings** → **ovc-ai** (chỉ chủ repo). Mặc định ovc-ai tắt; lưu một model là bật review.
1. Chọn **Provider**: OpenAI, Anthropic hoặc Google Gemini. Base URL để trống = API chính hãng; với Gemini là `https://generativelanguage.googleapis.com/v1beta/openai` (key lấy ở Google AI Studio). Server tương thích OpenAI khác (OpenRouter, Ollama…) thì chọn OpenAI rồi nhập Base URL.
2. Nhập API key, bấm **Load models** để lấy danh sách model rồi chọn model và **Effort** (mức suy nghĩ). OpenAI và Gemini có Low/Medium/High (gửi dưới dạng `reasoning_effort`); Anthropic có thêm Extra high và Max (`output_config.effort`). "Model default" thì không gửi gì. Model không có reasoning có thể bỏ qua hoặc báo lỗi khi đặt effort.
3. Bấm **Save and turn on reviews**. Key được mã hoá bằng `OVC_SECRETS_KEY` (server phải có biến này) và không bao giờ được trả lại. Đổi provider hoặc Base URL thì key cũ bị bỏ, phải nhập lại.
4. Nếu server có model riêng (các biến `OVC_AI_*` ở trên), có nút **Use the server's model** để dùng nó thay vì nhập key. **Stop reviews** tắt review và xoá model, key của repo.

Sau đó review chạy tự động, không cần bấm gì: khi bật ovc-ai (các PR đang mở chưa được review), khi tạo PR mới, và mỗi lần push thêm commit vào nhánh của một PR đang mở. Nếu review lỗi, trang PR có nút **Try again** (cần quyền ghi).

Base URL trỏ vào địa chỉ nội bộ (localhost, 10.x, 192.168.x, 169.254.x…) bị chặn để chủ repo không gọi được vào mạng của server. Khi chạy local với Ollama, đặt `OVC_AI_ALLOW_PRIVATE_URLS=1` (`dev.sh` đã bật sẵn).

## Cần biết
- Model phải hỗ trợ **tool calling**.
- Diff và các file model mở ra được gửi tới `OVC_AI_BASE_URL` hoặc nhà cung cấp. File `.env*`, `*.pem`, `*.key` và vài file credential bị giữ lại; secret viết thẳng trong code thì vẫn bị gửi.
- Ollama: cửa sổ ngữ cảnh mặc định có thể nhỏ, PR lớn sẽ bị cắt mà không báo. Tăng bằng `OLLAMA_CONTEXT_LENGTH=32768 ollama serve`.
- Model nhỏ chạy local chậm và hay sai hơn. Luôn kiểm tra lại trước khi sửa theo.
- Lỗi của review hiện ngay trên trang PR, chi tiết ở log server.
- Chưa có trong Helm chart: deploy lên Kubernetes cần thêm biến vào Secret `ovc-api` và mở NetworkPolicy.
