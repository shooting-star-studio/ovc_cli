# ovc Actions (chạy ở máy local)

Workflow viết cho GitHub, đặt trong `.ovc/workflows/`, chạy bằng **runner chính thức của GitHub** mỗi khi `ovc push`.

## Chạy thử

1. `./dev.sh` (cần Docker). Script bật API, dispatcher và web.
2. Tạo repo trên web, mở tab **Actions**, bấm **Enable Actions** (chỉ owner bấm được).
3. Thêm `.ovc/workflows/ci.yml` vào repo, commit rồi `ovc push`. Trong `.ovc/` chỉ có thư mục `workflows/` được commit, còn lại là dữ liệu của ovc. CLI `ovc` phải là bản có thay đổi này (bản cũ bỏ qua cả `.ovc/`); daemon đang chạy cần khởi động lại.
4. Xem run và log ở tab Actions.

## Dùng được

- Trigger `push` (lọc `branches`, `paths`) và `workflow_dispatch` (có `inputs`).
- Chạy tay mọi workflow từ tab Actions, kể cả workflow không khai `workflow_dispatch` (GitHub không cho).
- `jobs`, `steps`, `needs`, `if`, `env`, `matrix`, `outputs`, `defaults`, `fail-fast`, `continue-on-error`, `timeout-minutes`.
- `run:`, action JavaScript và composite (`uses: actions/setup-node@v4`), action trong repo (`./...`).
- `actions/checkout`: được thay bằng bước tải file của commit. Chỉ hỗ trợ input `path`.
- Hủy run, chạy lại.
- Trang của một run vẽ các job thành sơ đồ theo `needs`. Run thất bại có báo cáo Markdown ở dưới (chép hoặc tải file `.md`).
- Pull request chỉ merge được khi mọi job liên quan của commit đầu nhánh đã xanh (hoặc skipped): các run đã có của commit đó, cộng workflow `on: push` khớp nhánh và file thay đổi mà chưa chạy (chạy tay ở tab Actions). Tắt Actions thì không chặn.
- `secrets.*` và `vars.*`: đặt ở **Settings → Secrets and variables**. Giá trị secret được che trong log.

## Chưa dùng được

- Trong job **không có git**: repo ovc không phải git.
- `GITHUB_TOKEN`.
- `schedule`, `concurrency`, reusable workflow, environments.
- `actions/cache`, `upload-artifact`, `download-artifact`.
- `container:`, `services:`, Docker action, `docker build`.
- `pull_request`, `release` (ovc chưa có hai tính năng này).
- Runner Windows và macOS.

Workflow dùng `concurrency`, `services`, `container`, `environment` hoặc reusable workflow sẽ hiện thành run thất bại kèm lý do, thay vì chạy sai.

## Khác GitHub

- Log của một step hiện ra khi step đó xong, chưa hiện từng dòng.
- Image runner có ít tool cài sẵn hơn `ubuntu-latest` của GitHub.

## Bảo mật

- Code trong job chạy trong container riêng, giới hạn 2 CPU và 4 GB, nhưng **có mạng**: ở máy local nó gọi được MongoDB và MinIO của `dev.sh`. Chỉ chạy workflow bạn tin.
- Ai push được vào repo thì viết được workflow đọc secrets của repo đó, giống GitHub. Việc che trong log chỉ là so chuỗi.
- Mỗi runner chỉ được thao tác trên job của nó, qua URL chứa khóa ngẫu nhiên.

## Cấu hình

| Biến | Ở đâu | Ý nghĩa |
|---|---|---|
| `OVC_ACTIONS_DISPATCH_SECRET` | API và dispatcher | Đặt thì Actions bật |
| `OVC_SECRETS_KEY` | API | Khóa mã hóa secrets (`dev.sh` đặt sẵn) |
| `OVC_ACTIONS_URL` | API | Địa chỉ API nhìn từ container job (mặc định `http://host.docker.internal:$PORT`) |
| `OVC_URL`, `OVC_RUNNER_IMAGE`, `OVC_RUNNER_CAPACITY` | dispatcher | Địa chỉ API, image runner, số job song song (mặc định 2) |
