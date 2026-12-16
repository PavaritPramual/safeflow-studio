# SafeFlow Studio

SafeFlow Studio เป็นโครงงานศึกษาการกำกับคำสั่ง AI ด้วย Automata โดยใช้บ้านอัจฉริยะจำลองเป็นกรณีศึกษาหลัก Backend รุ่นแรกเก็บสถานะแอร์ หน้าต่าง และพัดลมในหน่วยความจำ และรับเหตุการณ์หน้าต่างจากผู้ทดลอง

- [สถานะโครงงานและเจ้าของงาน](docs/project-state.md)
- [สัญญาข้อมูลสำหรับ Core](docs/core-contract.md)
- [Automata Framework](docs/automata-framework.md)
- [แผนพัฒนา](docs/implementation-plan.md) และ [แผนทดสอบ](docs/test-plan.md)

## ทดสอบ Rust API กับ Automata Core

สาขานี้เรียก `automata_core::decide` ในเซิร์ฟเวอร์จริง รัน `pwsh -NoProfile -File ./scripts/test-home-scenarios.ps1` เพื่อทดสอบ H1–H4 และ NEW-01/02 บน Docker แล้วอ่าน [วิธีตรวจหลักฐาน](docs/experiments/home-scenarios/README.md) หากต้องการทดลองด้วยตนเองให้เปิด [Rust API](docs/rust-api.md)

## ลองบ้านจำลอง TypeScript

ใช้ Node.js 24 และ pnpm 11.25.0 การทดลองนี้ใช้เพียงไฟล์ใน repo

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm start
```

เปิด PowerShell อีกหน้าต่างแล้วเรียก API

```powershell
Invoke-RestMethod http://127.0.0.1:3000/api/v1/home/state
Invoke-RestMethod http://127.0.0.1:3000/api/v1/home/events -Method Post -ContentType 'application/json' -Body '{"type":"window.open"}'
Invoke-RestMethod http://127.0.0.1:3000/api/v1/home/state
```

สถานะเริ่มต้นคือหน้าต่างปิด แอร์เปิด และพัดลมปิด หลังส่งเหตุการณ์จะได้ `windowOpen: true` และ `acOn: true` ค่า `timeMs` คือเวลาที่บันทึกเมื่อเกิดเหตุการณ์ ใช้ `window.close` เพื่อปิดหน้าต่าง ส่งชนิดเหตุการณ์อื่นจะได้ HTTP 400 การเริ่มเซิร์ฟเวอร์ใหม่จะโหลดสถานะตั้งต้น

## เปิดด้วย Docker Compose

ใช้ Docker Engine ที่รัน Linux containers แล้วสั่งจากโฟลเดอร์ repo

```sh
docker compose up --build
```

เมื่อ backend พร้อม ให้ลองคำขอ API ด้านบนที่ `http://127.0.0.1:3000` ได้เลย ใช้ `docker compose down` เพื่อหยุดบริการ ตัวจำลองเก็บข้อมูลในหน่วยความจำ ดังนั้นเมื่อสร้าง container ใหม่ บ้านจะกลับสู่สถานะตั้งต้น

## เปิด Rule Editor

รัน `pnpm install` แล้วรัน `pnpm dev:web` เปิด URL ที่แสดงในเทอร์มินัล กระดานเก็บฉบับร่างไว้ในเบราว์เซอร์ที่ใช้วาด

## พัฒนาร่วมกัน

ฝั่ง Studio ทำเว็บ ตัวจำลอง และการเชื่อม AI ฝั่ง Core ทำตัวตัดสิน UPPAAL และกรณีจองห้องประชุม เริ่มงานจาก `dev` ด้วย branch ชื่อ `feat/<ชื่องาน>` แล้วเปิด pull request กลับเข้า `dev` เมื่อพร้อมส่งรุ่น ให้เปิด pull request จาก `dev` เข้า `main` สาขา Rust ให้เปิด PR เข้า `feat/rust-pilot` และเทียบผลกับ [เกณฑ์เจ็ดแถว](docs/experiments/rust-pilot-home-oracle-v1.0.md) เมื่อถึงช่วงเชื่อม KKU IntelSphere ให้เจ้าของบัญชีป้อนคีย์ในเครื่องตนเอง

- [เปิดและทดสอบ Rust API](docs/rust-api.md)
- [นโยบายบ้าน](docs/experiments/rust-pilot-home-policy.md)
