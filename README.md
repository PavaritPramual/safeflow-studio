# SafeFlow Studio

SafeFlow Studio เป็นโครงงานศึกษาการกำกับคำสั่ง AI ด้วย Automata โดยใช้บ้านอัจฉริยะจำลองเป็นกรณีศึกษาหลัก Backend รุ่นแรกเก็บสถานะแอร์ หน้าต่าง และพัดลมในหน่วยความจำ และรับเหตุการณ์หน้าต่างจากผู้ทดลอง

- [สถานะโครงงานและเจ้าของงาน](docs/project-state.md)
- [สัญญาข้อมูลสำหรับ Core](docs/core-contract.md)
- [Automata Framework](docs/automata-framework.md)
- [แผนพัฒนา](docs/implementation-plan.md) และ [แผนทดสอบ](docs/test-plan.md)

## ลองบ้านจำลอง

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

## เปิด Studio

รัน `pnpm install` แล้วรัน `pnpm dev:web` เปิด URL ที่แสดงในเทอร์มินัล กระดานเก็บฉบับร่างไว้ในเบราว์เซอร์ที่ใช้วาด

เปิด `/dashboard` เพื่อดูสถานะบ้านปัจจุบัน ใช้ `/rules` วาดกฎ และใช้ `/run-history` ดูประวัติเมื่อเชื่อม Rust API ส่วนหน้า Experiments สำหรับเริ่มรอบและส่งเหตุการณ์เป็น [งานถัดไป](docs/implementation-plan.md#studio-experiments) ดูการตั้งค่า API และวิธีรันเทสต์ใน [คู่มือ Studio](docs/studio-ux.md)

## พัฒนาร่วมกัน

ฝั่ง Studio ทำเว็บ ตัวจำลอง และการเชื่อม AI ฝั่ง Core ทำตัวตัดสิน UPPAAL และกรณีจองห้องประชุม เริ่มงานจาก `dev` ด้วย branch ชื่อ `feat/<ชื่องาน>` แล้วเปิด pull request กลับเข้า `dev` เมื่อพร้อมส่งรุ่น ให้เปิด pull request จาก `dev` เข้า `main` เมื่อเชื่อม Core ให้ใช้ตัวอย่างจากสัญญาข้อมูลเป็นเกณฑ์เทียบผลจริง เมื่อถึงช่วงเชื่อม KKU IntelSphere ให้เจ้าของบัญชีป้อนคีย์ในเครื่องตนเอง
