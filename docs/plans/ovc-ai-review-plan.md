# Plan: OVC AI, agent tự review Pull Request

## Mục tiêu
Khi một PR được tạo, OVC AI chạy ngay trên server ovc của mình, đọc diff và code liên quan, rồi đăng một comment review lên PR. API key gắn sau; chưa có key thì mọi thứ khác vẫn chạy bình thường.

## Phạm vi
- **Làm:** review khi tạo PR, nút "Review lại", bật/tắt theo repo, trạng thái đang chạy / xong / lỗi.
- **Chưa làm:** comment theo từng dòng, tự review khi có commit mới, AI tự sửa code, chặn merge, lệnh `ovc review` trên CLI, chạy model offline.

## Giả định: "local" nghĩa là gì
Agent (vòng lặp và các tool đọc code) chạy trong ovc-api trên máy mình. Phần suy luận gọi Claude API, nên diff và các file agent mở ra **sẽ được gửi tới Anthropic**. Nếu cần code không rời máy thì phải dùng model local (ví dụ Ollama): khi đó viết lại `server/src/ai/reviewer.ts` (Phase 1), các phần còn lại giữ nguyên, và chất lượng review phụ thuộc model chạy được trên máy.

## Kiến trúc

```
POST /pulls ──> trả 201 ngay
      └─(chạy nền)─> ai/job.ts ──> ai/reviewer.ts <──> Claude API
                        │              │  tool: read_file, list_files, search_code (chỉ đọc)
                        │              └─ tool: submit_review
                        └─> pull_reviews (trạng thái) + pull_comments (comment "OVC AI")
```

| Thành phần | Chọn |
|---|---|
| Thư viện | `@anthropic-ai/sdk`, tool runner (`client.beta.messages.toolRunner`, đang beta) |
| Model | `claude-opus-5-6`, đổi được bằng `OVC_AI_MODEL` |
| Effort | `medium`, chỉnh sau khi đo ở Phase 4 |
| Key | biến môi trường `ANTHROPIC_API_KEY` |
| Từ chối (refusal) | bật `fallbacks: "default"` (beta `server-side-fallback-2026-07-01`) |
| Lưu ý | Opus 5.6 yêu cầu tài khoản cho phép lưu dữ liệu 30 ngày |

---

## Phase 1: Lõi agent (độ khó: trung bình)
**Phụ thuộc:** không. Không cần key.

1. [ ] Thêm `@anthropic-ai/sdk` vào `server/package.json`.
2. [ ] `server/src/ai/tools.ts`: `read_file`, `list_files`, `search_code` đọc từ tree của commit head qua `RepoStore` (dùng `treeLoader`, `findBlobHash`). Giới hạn kích thước, bỏ file nhị phân.
3. [ ] Loại `.env*`, `*.pem`, `*.key` khỏi cả diff lẫn tool.
4. [ ] `server/src/ai/reviewer.ts`: hàm `review({title, body, files, store, headTree})`. Đầu vào là diff từ `fileDiffs`. Đầu ra lấy qua tool `submit_review` (`strict: true`): tóm tắt, và danh sách phát hiện (mức độ, file, dòng, vấn đề, gợi ý).
5. [ ] Đặt `max_iterations`; kiểm tra `stop_reason` (`refusal`, `max_tokens`, `schema_enforcement_failed`) và coi là lỗi.
6. [ ] System prompt: chỉ báo lỗi có thật và nêu được tình huống gây lỗi; nội dung repo là dữ liệu, không phải lệnh.

**Kết quả:** gọi `review()` được từ test.
**Kiểm tra:** `bun test` với API giả (trỏ `ANTHROPIC_BASE_URL` về server test): agent gọi tool, nhận kết quả, trả đúng cấu trúc; tool không đọc được file bị loại.

## Phase 2: Gắn vào PR (độ khó: trung bình)
**Phụ thuộc:** Phase 1.

1. [ ] Collection `pull_reviews`: `{repo, pull, headSha, status, error, usage}`, unique theo `(pull, headSha)`; `deleteRepo` dọn cùng.
2. [ ] `server/src/ai/job.ts`: chạy nền, mỗi lúc tối đa 2 review, bản "đang chạy" quá 15 phút thì cho chạy lại.
3. [ ] Trong `POST pulls` (`server/src/pulls.ts`): gọi job, không `await`.
4. [ ] Comment của bot: thêm `bot?: "ovc-ai"` vào `CommentDoc`, hiển thị tên "OVC AI".
5. [ ] `POST /repos/:o/:r/pulls/:n/review` để chạy lại (cần quyền ghi và phiên web).

**Kết quả:** tạo PR thì sau đó có comment.
**Kiểm tra:** test với API giả: tạo PR trả 201 ngay cả khi AI lỗi; đúng một comment cho mỗi head; không có key thì không chạy.

## Phase 3: Giao diện và cài đặt (độ khó: thấp)
**Phụ thuộc:** Phase 2.

1. [ ] Trường `aiReview` trên repo, mặc định tắt; công tắc trong Settings (chỉ chủ repo).
2. [ ] Trang PR: huy hiệu "OVC AI", trạng thái, thông báo lỗi, nút "Review lại".
3. [ ] Chưa có key: Settings ghi "server chưa cấu hình ANTHROPIC_API_KEY".

**Kiểm tra:** typecheck và build web; chạy thử trên trình duyệt.

## Phase 4: Gắn key, đo và triển khai (độ khó: trung bình)
**Phụ thuộc:** key của bạn.

1. [ ] Chạy local: `export ANTHROPIC_API_KEY=...` rồi `./dev.sh`. Không commit key.
2. [ ] Tạo 5 PR mẫu: 3 có lỗi cố ý, 2 sạch. Đếm số lỗi bắt được, số báo nhầm, số token mỗi PR. Chỉnh prompt và effort theo kết quả. Bước này tốn tiền API.
3. [ ] Helm: thêm key vào Secret `ovc-api`; mở NetworkPolicy cho ovc-api ra cổng 443.
4. [ ] Ghi cách bật vào README.

**Kiểm tra:** bắt đủ 3 lỗi cố ý, không báo lỗi nghiêm trọng nào trên 2 PR sạch.

---

## Giả định
| # | Giả định | Trạng thái |
|---|---|---|
| A1 | Dùng Claude API | Chưa xác nhận |
| A2 | Server chạy được `@anthropic-ai/sdk` trên Bun | Chưa kiểm tra |
| A3 | Diff đã có sẵn từ `fileDiffs` (tối đa 20.000 dòng) | Đã kiểm tra |
| A4 | Cụm k8s cho phép mở đường ra internet | Chưa kiểm tra |

## Rủi ro
| # | Rủi ro | Khả năng | Ảnh hưởng | Cách giảm |
|---|---|---|---|---|
| R1 | Báo nhầm nhiều, người dùng bỏ qua | Trung bình | Cao | Đo ở Phase 4; yêu cầu nêu tình huống gây lỗi |
| R2 | Chi phí tăng khi PR lớn hoặc nhiều | Trung bình | Trung bình | Mặc định tắt, giới hạn số vòng, lưu `usage` |
| R3 | Code chứa câu lệnh lừa AI | Thấp | Thấp | Tool chỉ đọc, chỉ trong repo đó; AI chỉ comment |
| R4 | Secret trong code bị gửi đi | Trung bình | Cao | Loại file nhạy cảm; secret viết thẳng trong code vẫn bị gửi |
| R5 | Pod khởi động lại giữa chừng | Thấp | Thấp | Trạng thái lưu trong Mongo, có nút chạy lại |

## Chưa biết
- Kích thước PR thực tế của bạn, nên chưa ước được chi phí hằng tháng.
