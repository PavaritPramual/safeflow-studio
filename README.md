# SafeFlow Studio

SafeFlow Studio เป็นโครงงานศึกษาการกำกับคำสั่ง AI ด้วย Automata โดยใช้บ้านอัจฉริยะจำลองเป็นกรณีศึกษาหลัก Backend รุ่นแรกเก็บสถานะแอร์ หน้าต่าง และพัดลมในหน่วยความจำ และรับเหตุการณ์หน้าต่างจากผู้ทดลอง

- [สถานะโครงงานและเจ้าของงาน](docs/project-state.md)
- [สัญญาข้อมูลสำหรับ Core](docs/core-contract.md)
- [Automata Framework](docs/automata-framework.md)
- [แผนพัฒนาสองฝั่ง v1.1 และชุดทดสอบรับงาน · เค้าโครง RM ฉบับที่ 6](docs/team-development-plan.md)
- แผนตั้งต้นเดือนพฤศจิกายนสำหรับดูประวัติ · [การพัฒนา](docs/implementation-plan.md) และ [การทดสอบ](docs/test-plan.md)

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

## ทดลองคำสั่งผ่าน Core รุ่น 0.2.0

หลังเปิด backend แล้ว ให้รัน `pwsh -File scripts/test-home-http.ps1` จากราก repo สคริปต์รีเซ็ตบ้านและเล่น H1–H4 ผ่าน HTTP พร้อมอ่านสถานะกลับและตรวจประวัติรอบเก่า ใช้กับเซิร์ฟเวอร์ทดลองบนเครื่องที่พร้อมรีเซ็ตได้ เทสต์ระดับ Core และ backend ใช้ `pnpm test` ส่วนรายละเอียด response และสถานะ HTTP อยู่ใน [สัญญาข้อมูล Studio–Core](docs/core-contract.md)

## พัฒนาร่วมกัน

ฝั่ง Studio ทำเว็บ ตัวจำลอง และการเชื่อม AI ฝั่ง Core ทำตัวตัดสิน UPPAAL และกรณีจองห้องประชุม เริ่มงานจาก `dev` ด้วย branch ชื่อ `feat/<ชื่องาน>` แล้วเปิด pull request กลับเข้า `dev` เมื่อพร้อมส่งรุ่น ให้เปิด pull request จาก `dev` เข้า `main` เมื่อเชื่อม Core ให้ใช้ตัวอย่างจากสัญญาข้อมูลเป็นเกณฑ์เทียบผลจริง เมื่อถึงช่วงเชื่อม KKU IntelSphere ให้เจ้าของบัญชีป้อนคีย์ในเครื่องตนเอง
