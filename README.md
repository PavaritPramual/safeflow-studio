# SafeFlow Studio

SafeFlow Studio เป็นโครงงานศึกษาการกำกับคำสั่ง AI ด้วย Automata โดยใช้บ้านอัจฉริยะจำลองเป็นกรณีศึกษาหลัก แผน v1.4 ให้ทีมสาธิตกฎหนึ่งชุดตั้งแต่การแก้บนเว็บ การทวนสอบด้วย UPPAAL ไปจนถึงการอ่านสถานะจริงหลังคำสั่ง

- [แผนส่งมอบ 0.2.0–1.0.0](docs/implementation-plan.md#milestones) · [เริ่มงานฝั่ง Core](docs/implementation-plan.md#core-handoff) · [เกณฑ์รับงาน](docs/test-plan.md#matrix)
- [สถานะโครงงานและเจ้าของงาน](docs/project-state.md)
- [สัญญาข้อมูลสำหรับ Core](docs/core-contract.md)
- [Automata Framework](docs/automata-framework.md)
- [คู่มือ Studio และวิธีใช้ Rust API](docs/studio-ux.md)

## ลองบ้านจำลองบน dev

คำสั่งด้านล่างเปิด TypeScript API ที่อ่านสถานะและรับเหตุการณ์หน้าต่าง หากต้องการเริ่มรอบและดูประวัติ ให้เปิด [Rust API จากสาขาทดลอง](https://github.com/PavaritPramual/safeflow-studio/blob/28f14cc/docs/rust-api.md) แยกจากเว็บและกำหนด STUDIO_API_TARGET ตามคู่มือ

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

เปิด `/dashboard` เพื่อดูสถานะบ้านปัจจุบัน ใช้ `/rules` วาดกฎ และใช้ `/run-history` ดูประวัติเมื่อเชื่อม Rust API ใช้ `/experiments` เริ่มรอบ สร้างเหตุการณ์หน้าต่าง ส่ง ac.off และ fan.on เมื่อเชื่อม Rust API ที่ 28f14cc เลือกแถวใน Run History เพื่อตรวจและส่งออก JSON ดูการตั้งค่า API และวิธีรันเทสต์ใน [คู่มือ Studio](docs/studio-ux.md)

## พัฒนาร่วมกัน

งานเว็บและเอกสารเริ่มจาก dev แล้วส่ง PR เข้า dev งาน Rust ระหว่างทดลองให้ยึด [ฐานและวิธีส่งงาน Core](docs/implementation-plan.md#core-handoff) และส่ง PR เข้า feat/rust-pilot ก่อนรวมกับเว็บ ทีมทบทวนผลทั้งสองเครื่องแล้วเลือกฐานเดียวก่อนส่งรุ่นจาก dev เข้า main เก็บคีย์ผู้ให้บริการ AI ในเครื่องของเจ้าของบัญชี
