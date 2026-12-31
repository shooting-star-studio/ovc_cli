# Giao thức giữa actions/runner và server

Quan sát với `actions/runner` 2.339.1, server ở `server/src/actions/runner.ts` (2026-12-31).
Đây là giao thức nội bộ của GitHub: nâng phiên bản runner thì phải chạy lại thử nghiệm.

## Khởi động runner

`./run.sh --jitconfig <base64>`, không cần bước đăng ký. Bên trong là JSON của ba file:
`.runner` (`useV2Flow`, `serverUrlV2`, `ephemeral`), `.credentials` (OAuth, `authorizationUrl`),
`.credentials_rsaparams` (khóa RSA do server sinh).

## Các lời gọi, theo thứ tự

| Lời gọi | Việc |
|---|---|
| `POST /token` | Đổi JWT ký bằng khóa RSA lấy access token. Token trả về phải là JWT đúng dạng |
| `POST /session` | Mở session |
| `GET /message` | Long-poll. Không có job thì trả 202 |
| `POST /acknowledge` | Xác nhận đã thấy job |
| `POST /acquirejob` | Lấy toàn bộ nội dung job |
| `POST /renewjob` | Gia hạn khóa job |
| `POST /actions/build/{plan}/jobs/{job}/runnerresolve/actions` | Đổi `uses:` thành URL tải |
| `POST /twirp/github.actions.results.api.v1.WorkflowStepUpdateService/WorkflowStepsUpdate` | Trạng thái step |
| `POST /twirp/results.services.receiver.Receiver/Get{Step,Job}LogsSignedBlobURL` | Xin chỗ tải log lên |
| `PUT <logs_url>` | Nội dung log |
| `POST /twirp/.../Create{Step,Job}LogsMetadata` | Báo đã tải xong |
| `POST /completejob` | Kết luận, `outputs`, `stepResults` |
| `DELETE /session` | Đóng session |

## Gói job

`acquirejob` phải trả `messageType: "RunnerJobRequest"`, endpoint `SystemVssConnection`, và hai biến
`system.github.results_endpoint` (thiếu thì không gửi log) và `system.github.launch_endpoint`
(thiếu thì không tải được action). `inputs` và `contextData` dùng định dạng token riêng của runner;
xem `token` và `contextData` trong `workflow.ts`. `planId` và `jobId` phải là GUID.

## Cái bẫy đã gặp

- `serverUrl` và `serverUrlV2` phải kết thúc bằng `/`, nếu không runner bỏ mất đoạn cuối của đường dẫn.
- Lời gọi `runnerresolve/actions` luôn đi từ gốc host, không giữ đường dẫn của server.
- Long-poll phải ngắn hơn thời gian Bun đóng kết nối rảnh (10 giây).
- Tin hủy job phải mang đúng `jobId` đã cấp.
