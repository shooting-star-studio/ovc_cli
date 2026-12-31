# Plan: ovc Actions (giống GitHub Actions)

Trạng thái: **giai đoạn 1 và 2 chạy được ở local** (dùng Docker, chưa có k8s và Helm) · Cập nhật: 2026-12-31 · Xem `docs/actions.md`

## Mục tiêu

Workflow viết cho GitHub chạy được trên ovc mà không phải sửa: đặt file trong `.github/workflows/`, `ovc push`, xem run và log trên web.

## Hướng làm

Dùng **runner chính thức của GitHub** ([actions/runner](https://github.com/actions/runner), MIT). ovc-api đóng vai GitHub: nói đúng giao thức mà runner mong đợi. Mỗi job chạy trong một pod riêng, runner trong pod chỉ nhận một job rồi thoát.

```
ovc push -> ovc-api (run, job, log, MongoDB) -> web
                |  ^
  job đang chờ  |  |  nhận job, gửi log (runner gọi ra)
                v  |
            dispatcher -> Kubernetes API -> pod (actions/runner, một job)
```

So với bản plan trước (dùng `gitea-runner`): hành vi của step, biểu thức trong job, action và workflow command đúng như GitHub vì là cùng một chương trình. Đổi lại, giao thức của GitHub không có tài liệu công khai và có thể đổi theo phiên bản runner.

Tận dụng:

- [runner.server](https://github.com/ChristopherHX/runner.server) (MIT): bản giả lập không chính thức, dùng làm tham chiếu giao thức.
- `@actions/workflow-parser` và `@actions/expressions` (GitHub phát hành, TypeScript): đọc workflow và tính `${{ }}` ở server.
- `actions/runner-container-hooks`: chạy job container và service container bằng pod.

## Những chỗ không thể giống tuyệt đối

| Chỗ | Lý do | Cách xử lý |
|---|---|---|
| Lệnh `git` trong job | Repo ovc không phải git | `actions/checkout` đổi sang checkout của ovc. Muốn `git` chạy được thì server phải xuất repo dạng git (quyết định D1) |
| `pull_request`, `release`, tag | ovc chưa có các tính năng này | Mỗi cái cần plan riêng, làm trước giai đoạn 7 |
| `gh`, `actions/github-script` | Cần REST/GraphQL API của GitHub | Chỉ làm một phần API, ghi rõ phần hỗ trợ |
| `docker build`, `docker run` | Pod thường không có Docker | Cần máy riêng cho runner (quyết định D2) |
| Runner `windows-latest`, `macos-latest` | VPS chỉ có Linux | Không hỗ trợ cho đến khi có máy tương ứng |
| Image `ubuntu-latest` | Image của GitHub là VM cài sẵn rất nhiều tool | Image của ovc ít tool hơn, ghi rõ danh sách |

## Ràng buộc

- Server viết bằng TypeScript trên Bun.
- Actions chỉ bật khi `OVC_STORE=cloud`, và admin bật cho từng repo.
- Lỗi ở phần Actions không được làm `ovc push` thất bại.
- Ghim phiên bản runner, tắt tự cập nhật.
- Deploy theo đường hiện có: Helm chart `ovc-server`, `deploy.yml`, dev trước. Công tắc `actions.enabled` mặc định tắt.

---

## Giai đoạn 0: Thử giao thức

Mục tiêu: chứng minh runner chính thức chạy được một job do server Bun giao.

| ID | Việc | Xong khi |
|---|---|---|
| 0.1 | Chạy runner.server ở local, nối `actions/runner`, ghi lại toàn bộ request và response | Có tài liệu `docs/actions-protocol.md` |
| 0.2 | Server Bun giả: đăng ký runner, mở session, giao một job viết cứng, nhận log và kết quả | Job `run: echo` và `uses: actions/setup-node@v4` chạy xanh |
| 0.3 | Thử `upload-artifact@v4` và `cache@v4` trỏ về server giả (v4 có thể từ chối server không phải github.com) | Biết phải làm API nào, hoặc phải thay action |
| 0.4 | Chạy runner trong một pod trên VPS | Một job chạy trong pod rồi pod bị xóa |

**Cổng:** 0.2 không đạt thì dừng, quay về phương án `gitea-runner`.

## Giai đoạn 1: Server lõi

Phụ thuộc: giai đoạn 0.

| ID | Việc | File chính | Xong khi |
|---|---|---|---|
| 1.1 | Collection và index: `runners`, `runs`, `jobs`, `job_logs` | `server/src/actions/model.ts` | Index tạo lúc khởi động |
| 1.2 | Đăng ký runner dùng một lần, session, token | `server/src/actions/runner.ts` | Token sai bị từ chối |
| 1.3 | Giao mỗi job cho đúng một runner (cập nhật nguyên tử) | `server/src/actions/queue.ts` | Hai runner hỏi cùng lúc, chỉ một nhận |
| 1.4 | Nhận trạng thái step, log, `outputs`; gia hạn khóa job | `server/src/actions/results.ts` | Gửi lại không nhân đôi log |

## Giai đoạn 2: Push, chạy, xem

Bản dùng được đầu tiên. Phụ thuộc: giai đoạn 1.

| ID | Việc | File chính | Xong khi |
|---|---|---|---|
| 2.1 | Đọc workflow bằng `@actions/workflow-parser` | `server/src/actions/workflow.ts` | YAML sai tạo run thất bại kèm lý do |
| 2.2 | Trigger `push` (lọc `branches`, `paths`) và `workflow_dispatch` | `server/src/actions/trigger.ts`, `server/src/index.ts` (`updateRef`) | Trigger lỗi thì push vẫn thành công |
| 2.3 | `needs`, `matrix`, `if`, `outputs` | `server/src/actions/scheduler.ts` | Đồ thị `test (matrix) -> build -> deploy` chạy đúng, kể cả khi job trước lỗi |
| 2.4 | Dispatcher: thấy job chờ thì tạo pod, xong thì xóa | `server/src/actions/dispatcher.ts` | Chạy riêng, không chung process mở ra internet |
| 2.5 | Checkout của ovc bằng job token chỉ đọc, một repo | action riêng | Job đọc đúng file ở đúng commit |
| 2.6 | Helm: namespace `ovc-actions-<env>`, RBAC tối thiểu, NetworkPolicy, ResourceQuota; chặn `/api/actions` ở ingress | `deploy/helm/ovc-server/` | Pod job không tới được MongoDB, MinIO, API cluster |
| 2.7 | Web: tab Actions, đồ thị job, log trực tiếp, "Run workflow" | `web/app/(app)/[owner]/[repo]/actions/` | Xem được log khi job đang chạy |

**Nghiệm thu:** trên dev, push repo mẫu có matrix và `needs`, mọi job xanh.

## Giai đoạn 3: Secrets và điều khiển

| ID | Việc | Xong khi |
|---|---|---|
| 3.1 | Secrets, variables theo repo, org; mã hóa khi lưu; che trong log | Log chỉ hiện `***` |
| 3.2 | `concurrency`, hủy, chạy lại, `timeout-minutes`, job treo | Tắt pod giữa chừng, run vẫn kết thúc |
| 3.3 | `schedule` | Hai pod ovc-api, mỗi mốc chỉ một run |
| 3.4 | Reusable workflow (`workflow_call`) | Workflow gọi workflow chạy đúng |
| 3.5 | Environments có người duyệt | Job chờ đến khi được duyệt |

## Giai đoạn 4: Artifacts và cache

| ID | Việc | Xong khi |
|---|---|---|
| 4.1 | Service artifacts lưu trên MinIO, theo kết quả 0.3 | Job sau tải được artifact của job trước |
| 4.2 | Service cache, tách theo repo và nhánh | Repo này không đọc được cache repo khác |
| 4.3 | Giới hạn dung lượng, tự xóa dữ liệu cũ | Dữ liệu quá hạn bị xóa |

## Giai đoạn 5: Container và Docker

Phụ thuộc: quyết định D2.

| ID | Việc | Xong khi |
|---|---|---|
| 5.1 | `container:` và `services:` bằng container hooks | Job dùng service `postgres` chạy xanh |
| 5.2 | Docker action và `docker build` | `docker/build-push-action` chạy được trên máy runner riêng |

## Giai đoạn 6: Tương thích API

| ID | Việc | Xong khi |
|---|---|---|
| 6.1 | `GITHUB_TOKEN` và `permissions:` | Token không vượt quyền đã khai |
| 6.2 | Phần REST API mà các action phổ biến gọi | Danh sách action thử nghiệm chạy xanh |
| 6.3 | (Nếu chọn D1) xuất repo dạng git | `git log`, `git describe` chạy trong job |

## Giai đoạn 7: Pull request và release

Làm sau khi ovc có pull request, tag, release: trigger `pull_request`, `pull_request_target`, `release`, và quy tắc không đưa secrets cho PR từ fork.

---

## Quyết định cần chốt

| # | Câu hỏi | Đề xuất |
|---|---|---|
| D1 | Có cần lệnh `git` chạy được trong job không? | Chưa. Làm sau giai đoạn 4 nếu người dùng cần |
| D2 | Docker chạy ở đâu? | Một VPS riêng cho runner. Không bật `privileged` trên máy đang chạy prod |

## Rủi ro

| # | Rủi ro | Ảnh hưởng | Giảm thiểu |
|---|---|---|---|
| R1 | Giao thức GitHub đổi theo phiên bản runner | Cao | Ghim phiên bản, test hợp đồng từ 0.2 |
| R2 | Code trong job phá hoại hoặc đọc dữ liệu cluster; prod cùng máy | Cao | Namespace riêng, NetworkPolicy, quota, admin bật từng repo, máy riêng |
| R3 | Action mới đòi runner mới hơn bản đã ghim | Trung bình | Nâng phiên bản định kỳ, chạy lại test hợp đồng |
| R4 | Job ngốn tài nguyên làm chậm ovc prod | Cao | ResourceQuota, giới hạn job song song |

## Chưa kiểm chứng

- Runner chính thức có nối được với server Bun tự viết không (0.2).
- Artifacts và cache v4 (0.3).
- VPS có đủ CPU, RAM để chạy job cạnh prod không.
