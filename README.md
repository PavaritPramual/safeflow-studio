# SafeFlow Studio

SafeFlow Studio เป็นโครงงานศึกษาการกำกับคำสั่ง AI ด้วย Automata โดยใช้บ้านอัจฉริยะจำลองเป็นกรณีศึกษาหลัก ทีมรับรองแผน v1.6 จาก RC4 แล้ว และกำลังตรวจการทำงานร่วมกันสำหรับ 0.3.0 เป้าหมายคือให้ทีมสาธิตกฎหนึ่งชุดตั้งแต่การแก้บนเว็บ การทวนสอบด้วย UPPAAL ไปจนถึงการอ่านสถานะจริงหลังคำสั่ง

**งานปัจจุบัน · 0.3.0** ปิด [J2 สำหรับตัวอย่างร่วม](docs/experiments/0.3.0/J2-acceptance.md) แล้ว กำลังตรวจ [J3 ฝั่ง Studio](docs/experiments/0.3.0/J3-studio.md) ตาม [แผน Studio และ Core](docs/superpowers/plans/2026-12-25-safeflow-0.3.0-implementation.md) ดู [สถานะการตรวจ](docs/project-state.md) และ [บันทึกรับรอง v1.6](docs/project-state.md#v16)

- [แผนส่งมอบ 0.2.0–1.0.0](docs/implementation-plan.md#milestones) · [เริ่มงานฝั่ง Core](docs/implementation-plan.md#core-handoff) · [เกณฑ์รับงาน](docs/test-plan.md#matrix)
- [สถานะโครงงานและเจ้าของงาน](docs/project-state.md)
- [สัญญาข้อมูลสำหรับ Core](docs/core-contract.md)
- [Automata Framework](docs/automata-framework.md)
- [คู่มือ Studio และวิธีใช้ Rust API](docs/studio-ux.md)

## เปิด Studio พร้อม Rust API

ใช้ Docker Engine แบบ Linux, Node.js 24 และ pnpm 11.25.0 รันจากราก repo บน dev หลังรวมรุ่น 0.2.0

```sh
pnpm install --frozen-lockfile
docker compose up --build -d
pnpm dev:web
```

เปิด URL ที่ Vite แสดง เว็บใช้ API ที่ http://127.0.0.1:3000 โดยปริยาย หากยังตั้ง STUDIO_API_TARGET จากรอบทดลอง ให้ล้างตัวแปรหรือชี้ไปที่พอร์ต 3000 ปิดบริการด้วย `docker compose down` เมื่อเลิกใช้ ประวัติอยู่ในหน่วยความจำและจะหายเมื่อบริการหยุด

ที่ Experiments เลือก Start new run แล้ว Open window ส่ง `ac.off` จะเห็น Allowed และแอร์ปิด เริ่มรอบใหม่ เปิดหน้าต่างอีกครั้งแล้วส่ง `fan.on` จะเห็น Denied และพัดลมยังปิด ไปที่ View history เพื่อดูผลและ Export JSON

## ตรวจระบบ

```powershell
pnpm typecheck
pnpm test
pwsh -NoProfile -File ./scripts/test-home-scenarios.ps1
```

`pnpm test` คงเทสต์ฐาน TypeScript เดิม ชุดสถานการณ์ใช้ Docker แยกทดสอบ API และ Core จริง ดู [วิธีตรวจ Rust และเว็บครบชุด](docs/test-plan.md#rust-checks) และ [ผลตรวจข้ามเครื่อง](docs/acceptance-0.2.0.md) สำหรับการรันแบบ native ใช้ Rust 1.96 และ `cargo run --locked -p safeflow-api` แทน Compose

- [สัญญา HTTP](docs/rust-api.md) · [วิธีตรวจหลักฐาน](docs/experiments/home-scenarios/README.md)
- โมเดลบ้านรองรับคำสั่งควบคุม `ac.off` และ `fan.on` การเปิดแอร์หลังพักยังอยู่ในชุดทดสอบ กฎบนกระดานยังเป็นร่างในเบราว์เซอร์ ไม่มีผล UPPAAL หรือการทดลอง LLM ในรุ่นนี้
- `compose.rust.yaml` คงพอร์ตเดิม 3001 สำหรับตรวจย้อนหลัง ส่วน `compose.legacy.yaml` และ `pnpm start:legacy` ใช้ทวนฐาน TypeScript ที่พอร์ต 3000 เมื่อปิดบริการหลักแล้วเท่านั้น
