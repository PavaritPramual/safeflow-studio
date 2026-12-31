# SafeFlow Studio

**ถ้าหน้าต่างเปิดอยู่และแอร์ยังทำงาน ทำไมระบบถึงปฏิเสธคำสั่งเปิดพัดลม?**

SafeFlow Studio เป็นโครงงานวิจัยการใช้ Automata กำกับคำสั่ง AI ในบ้านจำลอง ก่อนส่งคำสั่งไปยังอุปกรณ์ Rust Core ตรวจว่าบ้านจะอยู่ในสถานะใดหลังทำตามคำสั่ง ถ้าเปิดพัดลมตอนนี้ แอร์จะยังทำงานขณะหน้าต่างเปิดอยู่ กฎจึงปฏิเสธคำสั่ง แต่อนุญาตให้ปิดแอร์เพื่อแก้สถานะนั้น

**0.3.0 · ต้นแบบที่ผ่านการตรวจรับร่วม** ทดลองผ่านเว็บกับ Rust API และตัวจำลองได้แล้ว ผู้ทดลองเป็นคนส่งคำสั่งเอง ยังไม่ได้เปิดให้ AI ควบคุมอุปกรณ์

[ผลตรวจ S1–S7](docs/acceptance-0.3.0.md) · [คู่มือ Studio](docs/studio-ux.md) · [แผนถึง 1.0.0](docs/implementation-plan.md#milestones)

![Dashboard แสดงขั้นที่ 2 เมื่อ Core ปฏิเสธ fan.on สถานะยังเป็น 110 ส่วนขั้นที่ 4 หลังปิดแอร์ Core อนุญาตคำสั่งเดิม](docs/images/state-flow-0.3.0.png)

[ดูภาพขนาดเต็ม](docs/images/state-flow-0.3.0.png) · ภาพจาก [การทดสอบกับ Rust API](apps/web/tests/state-flow.spec.ts) ขณะดูขั้นที่ 2 ย้อนหลัง ตัวเลขสามหลักเรียงตาม **หน้าต่าง · แอร์ · พัดลม** โดย `1` คือเปิด และ `0` คือปิด

| ขั้น | เหตุการณ์หรือคำสั่ง | ผลที่เห็นใน Dashboard | สถานะก่อน → หลัง |
|---|---|---|---|
| 1 | เปิดหน้าต่าง `window.open` | External event · สภาพบ้านเปลี่ยนจากภายนอก | `010 → 110` |
| 2 | เปิดพัดลม `fan.on` | Denied · พัดลมยังปิด | `110 → 110` |
| 3 | ปิดแอร์ `ac.off` | Allowed · แอร์หยุดทำงาน | `110 → 100` |
| 4 | เปิดพัดลม `fan.on` อีกครั้ง | Allowed · พัดลมทำงานได้แล้ว | `100 → 101` |

## เปิด Studio พร้อม Rust API

ใช้ Docker ที่รัน Linux containers ได้ พร้อม Docker Compose, Node.js 24 และ pnpm 11.25.0 รันจากรากของ repo

```sh
pnpm install --frozen-lockfile
docker compose up --build -d
pnpm dev:web
```

เปิด URL ที่ Vite แสดง เว็บใช้ API ที่ http://127.0.0.1:3000 โดยปริยาย หากเคยตั้ง `STUDIO_API_TARGET` ให้ล้างตัวแปรหรือชี้ไปที่พอร์ต 3000

1. ที่ **Experiments** เลือก **Start new run** แล้วกด **Open window**
2. ในรอบเดิม เลือก `fan.on` แล้วกด **Send command** ทำซ้ำด้วย `ac.off` และ `fan.on` ตามลำดับ
3. ไปที่ **Dashboard → State flow** เลือกขั้นที่ 2 กับ 4 เพื่อเทียบผล หน้าเว็บตรวจประวัติทุก 3 วินาทีเมื่อเปิดดูอยู่
4. เก็บผลที่ **Run History → Export JSON** ก่อนหยุดเว็บด้วย `Ctrl+C` และปิด API ด้วย `docker compose down` ประวัติในหน่วยความจำจะหายเมื่อ API หยุด

## ขอบเขตของต้นแบบ

- **Standard Home** ใช้เหตุการณ์หน้าต่างเปิดและปิด คำสั่งควบคุมที่รองรับคือ `ac.off` และ `fan.on` กราฟแสดงสถานะอุปกรณ์ที่สังเกตได้จากประวัติ
- **Rule Editor และ Experimental Home** เก็บร่างในเบราว์เซอร์ การแก้ร่างยังไม่มีผลกับกฎที่ Rust Core ใช้ตัดสิน
- **ผลตรวจรับ** [S4](docs/acceptance-0.3.0.md#s4) ทดสอบคำขอซ้อนกันจากสอง IP บน Docker host เดียว ยังต้องทวนบนสองเครื่องจริง ส่วน S7 ตรวจความพร้อมของ UPPAAL ด้วย `tiny.xml` เท่านั้น
- **แผน 0.4.0** เพิ่ม `ac.on` เงื่อนไขเวลา และ [การทวนสอบโมเดลบ้าน](docs/test-plan.md#verify)

## ตรวจระบบ

```powershell
pnpm typecheck
pnpm test
pwsh -NoProfile -File ./scripts/test-home-scenarios.ps1
```

`pnpm test` คงเทสต์ฐาน TypeScript เดิม ชุดสถานการณ์ใช้ Docker แยกทดสอบ API และ Core จริง ดู [วิธีตรวจ Rust และเว็บครบชุด](docs/test-plan.md#rust-checks) และ [ผลตรวจข้ามเครื่อง](docs/acceptance-0.2.0.md) สำหรับการรันแบบ native ใช้ Rust 1.96 และ `cargo run --locked -p safeflow-api` แทน Compose

`compose.rust.yaml` คงพอร์ตเดิม 3001 สำหรับตรวจย้อนหลัง ส่วน `compose.legacy.yaml` และ `pnpm start:legacy` ใช้ทวนฐาน TypeScript ที่พอร์ต 3000 เมื่อปิดบริการหลักแล้วเท่านั้น

## เอกสารสำหรับทีม

`main` แสดงความคืบหน้าที่ผ่านการตรวจรับ ส่วน `dev` ใช้รวมงานระหว่างพัฒนา การนำ 0.3.0 ขึ้นหน้าแรกยังคงเกณฑ์ส่งมอบ 1.0.0 ตามแผนเดิม

- [สถานะและเจ้าของงาน](docs/project-state.md) · [เริ่มงานฝั่ง Core](docs/implementation-plan.md#core-handoff) · [เกณฑ์รับงาน](docs/test-plan.md#matrix)
- [Automata Framework](docs/automata-framework.md) · [สัญญาข้อมูล Core](docs/core-contract.md) · [สัญญา HTTP](docs/rust-api.md) · [วิธีตรวจหลักฐาน](docs/experiments/home-scenarios/README.md)
