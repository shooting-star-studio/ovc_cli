# Plan: ovc Actions (CI chạy như GitHub Actions)

Trạng thái: **chưa bắt đầu** · Viết ngày: 2026-12-31

## Mục tiêu

Người dùng đặt file `.ovc-ci/workflows/*.yml` (cú pháp GitHub Actions) vào repo, chạy `ovc push`, và xem job chạy cùng log trên web.

## Phạm vi

- **Làm:** trigger `push`, `workflow_dispatch`, `schedule`; `jobs`, `steps`, `needs`, `if`, `env`, `matrix`, `outputs`, `concurrency`; `uses:` và `run:`; secrets và variables; log, hủy, chạy lại; artifacts và cache.
- **Chưa làm:** trigger `release` và `pull_request` (ovc chưa có tag, release, pull request; mỗi cái cần plan riêng), environments có duyệt tay, reusable workflow (`workflow_call`), runner do người dùng tự cài.

## Cách làm

Dùng runner của Gitea ([gitea/runner](https://gitea.com/gitea/runner), trước đây gọi là act_runner). ovc-api đóng vai server Gitea: nói đúng giao thức `runner.v1.RunnerService` dưới đường dẫn `/api/actions`.

```
ovc push -> ovc-api (tạo run, job) <- gitea-runner (hỏi job, gửi log) -> pod chạy job
                    |
                    +-> MongoDB (run, job, log) -> web
```

Ba điểm thay đổi so với bản thảo luận trước:

1. **`actions/checkout`:** server đổi `uses: actions/checkout@*` thành action checkout của ovc (URL đầy đủ) ngay trong YAML trước khi giao cho runner. Không dùng `DEFAULT_ACTIONS_URL`, vì nó đổi nguồn của mọi action, kể cả `actions/setup-node`.
2. **Chạy job bằng chế độ Kubernetes của runner** (mỗi job là một pod, không cần Docker daemon hay `--privileged`). Đổi lại không chạy được Docker action và bước `docker://`.
3. **Artifacts và cache** do cache server của runner phục vụ, theo README của runner. ovc có thể không phải tự viết API này.

## Ràng buộc

- Server viết bằng TypeScript trên Bun. Parse YAML bằng `Bun.YAML`.
- Actions chỉ bật khi server chạy `OVC_STORE=cloud` (có tài khoản và quyền).
- Lỗi ở phần Actions không được làm `ovc push` thất bại.
- Repo phải được admin bật Actions thì workflow mới chạy.

---

## Giai đoạn 0: Thử giao thức (Trung bình)

Mục tiêu: chứng minh runner thật nói chuyện được với code Bun trước khi viết phần còn lại.
Phụ thuộc: không.

| ID | Subtask | Xong khi |
|---|---|---|
| 0.1 | Sinh code TypeScript từ [actions-proto-def](https://gitea.com/gitea/actions-proto-def) vào `server/src/actions/proto/`; ghi lại tên header uuid và token lấy từ mã nguồn | Code sinh ra build được; tên header được ghi trong plan này |
| 0.2 | Server giả trả lời `Register`, `Declare`, `FetchTask`, `UpdateTask`, `UpdateLog`; chạy `gitea-runner` ở máy local | Runner đăng ký được, nhận một job `echo` viết cứng, log về đến server |
| 0.3 | Kiểm tra: mã hóa trên dây (protobuf hay JSON), một Task chứa một job hay nhiều, ai tính `if` và `needs` | Ba câu trả lời được ghi vào mục "Chưa biết" bên dưới |
| 0.4 | Thử chế độ Kubernetes trên VPS, kiểm tra phiên bản k8s (cần từ 1.30) và runner pod có cần quyền đặc biệt không | Một job chạy trong pod riêng, hoặc có quyết định đổi sang cách chạy khác |

**Cổng:** nếu 0.2 hoặc 0.4 không đạt, dừng lại và xem lại cách làm.

## Giai đoạn 1: Runner kết nối ovc-api (Trung bình)

Phụ thuộc: giai đoạn 0.

| ID | Subtask | File chính | Xong khi |
|---|---|---|---|
| 1.1 | Collection và index: `runners`, `runs`, `jobs`, `job_logs` | `server/src/actions/model.ts` | Index được tạo lúc khởi động |
| 1.2 | Token đăng ký (admin tạo), `Register`, `Declare`, xác thực runner; lưu token dạng hash | `server/src/actions/runner.ts`, `server/src/admin.ts` | Token sai bị từ chối; runner hiện trong DB |
| 1.3 | `FetchTask`: giao mỗi job cho đúng một runner (cập nhật nguyên tử) | `server/src/actions/runner.ts` | Test hai runner hỏi cùng lúc: chỉ một runner nhận |
| 1.4 | `UpdateTask`, `UpdateLog` (ghi nối tiếp theo `index`, gửi lại không bị trùng), lưu `outputs` | như trên | Test gửi lại cùng một lô log không nhân đôi dòng |
| 1.5 | Gắn `/api/actions/*` vào `dispatch` | `server/src/index.ts` | Các route repo hiện có vẫn qua hết test |

## Giai đoạn 2: Push, chạy, xem trên web (Cao)

Đây là bản dùng được đầu tiên. Phụ thuộc: giai đoạn 1.

| ID | Subtask | File chính | Xong khi |
|---|---|---|---|
| 2.1 | Parse workflow và kiểm tra lỗi (vòng lặp `needs`, thiếu `runs-on`) | `server/src/actions/workflow.ts` | Test với YAML đúng và sai; lỗi hiện thành một run thất bại kèm lý do |
| 2.2 | Lọc `on.push`: `branches`, `branches-ignore`, `paths`, `paths-ignore`, dùng `fileChanges` của changeset | `server/src/actions/trigger.ts` | Bảng test cho từng bộ lọc |
| 2.3 | Gọi trigger sau `recordPush`, đọc workflow từ tree của commit mới | `server/src/index.ts` (`updateRef`) | Push trả về ngay; trigger ném lỗi thì push vẫn thành công |
| 2.4 | Tách matrix thành job, sắp thứ tự theo `needs`, tính trạng thái run | `server/src/actions/scheduler.ts` | Test đồ thị `test (matrix) -> build -> deploy`, gồm trường hợp job trước thất bại |
| 2.5 | Tính biểu thức `${{ }}` ở phần server cần (theo kết quả 0.3), dựng context `github.*`, `env`, `matrix`, `needs` | `server/src/actions/expr.ts` | Bảng test biểu thức |
| 2.6 | Job token: chỉ đọc, chỉ một repo, hết hạn khi job xong | `server/src/auth/service.ts` | Test token không đọc được repo khác và không push được |
| 2.7 | Action checkout của ovc (tải code bằng job token) và bước đổi `actions/checkout` trong YAML | repo action riêng, `server/src/actions/workflow.ts` | Job đọc đúng file ở đúng commit |
| 2.8 | API đọc run, job, log; bật/tắt Actions cho repo; `workflow_dispatch`; xóa repo thì xóa luôn run | `server/src/actions/routes.ts`, `server/src/auth/routes.ts` | Người không có quyền đọc repo nhận 403/404 |
| 2.9 | Web: tab Actions, danh sách run, đồ thị job, log (tự tải lại định kỳ), nút "Run workflow" | `web/app/(app)/[owner]/[repo]/actions/` | Theo bố cục demo `.archify/sequence-ovc-actions-*/actions-demo.html` |
| 2.10 | Helm: runner trong namespace riêng, RBAC tối thiểu, NetworkPolicy chỉ cho pod job ra ovc-api và internet; ingress chặn `/api/actions` từ ngoài | `deploy/helm/ovc-server/` | Từ trong pod job không kết nối được MongoDB, MinIO và API của cluster |

**Nghiệm thu giai đoạn:** trên môi trường dev, `ovc push` một repo mẫu có matrix và `needs`, mọi job chạy xong và log xem được trên web.

## Giai đoạn 3: Secrets và điều khiển run (Trung bình)

Phụ thuộc: giai đoạn 2.

| ID | Subtask | Xong khi |
|---|---|---|
| 3.1 | Secrets và variables theo repo và org, mã hóa khi lưu | DB không có giá trị thô; API không trả lại giá trị |
| 3.2 | Che secret trong log | Job `echo` secret chỉ hiện `***` |
| 3.3 | `concurrency` và `cancel-in-progress` | Push liên tiếp hủy đúng run cũ |
| 3.4 | Hủy run, chạy lại (cả run hoặc job lỗi) | Pod của job bị hủy được dọn |
| 3.5 | Job treo: quá `timeout-minutes` hoặc runner mất kết nối thì đánh dấu thất bại | Tắt runner giữa chừng, run vẫn kết thúc |
| 3.6 | Web: trang quản lý secrets, variables, nút hủy và chạy lại | Chỉ owner sửa được secrets |

## Giai đoạn 4: Artifacts, cache, schedule (Trung bình)

Phụ thuộc: giai đoạn 3.

| ID | Subtask | Xong khi |
|---|---|---|
| 4.1 | Bật cache server của runner, lưu trên MinIO; kiểm tra `actions/cache`, `upload-artifact@v4`, `download-artifact@v4` | Job sau tải được artifact của job trước; nếu cần thêm API ở server thì tách subtask mới |
| 4.2 | Tách cache theo repo | Repo này không đọc được cache của repo khác |
| 4.3 | Trigger `schedule` (UTC), chỉ chạy một lần dù có nhiều pod ovc-api | Test hai pod, mỗi mốc giờ tạo đúng một run |
| 4.4 | Giới hạn kích thước log và xóa run, log, artifact cũ | Dữ liệu quá hạn được xóa tự động |
| 4.5 | Tài liệu cho người dùng: cú pháp hỗ trợ và những điểm khác GitHub | `docs/actions.md` |

---

## Giả định

| # | Giả định | Trạng thái |
|---|---|---|
| A1 | Runner nhận URL đầy đủ trong `uses:` | Đã kiểm tra trong tài liệu Gitea |
| A2 | Có chế độ Kubernetes không cần Docker daemon (k8s từ 1.30) | Đã kiểm tra trong tài liệu runner, chưa chạy thử |
| A3 | `Task.workflow_payload` chứa một job đã tách matrix, nên server phải tự tách | Chưa kiểm tra (0.3) |
| A4 | Cache server của runner đủ cho artifacts v4 | Chưa kiểm tra (4.1) |
| A5 | VPS đủ CPU và RAM để chạy job cạnh ovc prod | Chưa kiểm tra |

## Rủi ro

| # | Rủi ro | Khả năng | Ảnh hưởng | Giảm thiểu |
|---|---|---|---|---|
| R1 | Code trong job (kể cả từ `uses:`) phá hoại hoặc đọc dữ liệu cluster; prod chạy cùng máy | Trung bình | Cao | Namespace riêng, NetworkPolicy, giới hạn tài nguyên, admin bật từng repo; cân nhắc máy riêng cho runner |
| R2 | Giao thức Gitea đổi khi runner lên phiên bản mới | Trung bình | Trung bình | Ghim phiên bản runner, test hợp đồng ở 0.2 |
| R3 | Bộ tính biểu thức lệch với GitHub | Cao | Trung bình | Chỉ làm phần server cần, ghi rõ phần hỗ trợ |
| R4 | Job ngốn tài nguyên làm chậm ovc prod | Trung bình | Cao | ResourceQuota, giới hạn số job chạy song song |

## Chưa biết

- Tên header xác thực của runner (0.1).
- Mã hóa trên dây là protobuf hay JSON (0.3).
- Server hay runner tính `if` của job (0.3).
- Runner pod ở chế độ Kubernetes cần quyền gì ngoài RBAC (0.4).
- Phiên bản Kubernetes trên VPS (0.4).

## Bước tiếp theo

- Làm giai đoạn 0 trước; cập nhật plan theo kết quả rồi mới chia việc giai đoạn 2.
