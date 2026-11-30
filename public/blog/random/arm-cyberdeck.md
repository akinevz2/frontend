# what the board is for

[this project essentially](https://github.com/AFK-surf/xnulinux)

the price picture hasn't moved: allwinner a733 boards (radxa cubie a7a, about $35 for 2 GB up to about $66 for 12 GB; orange pi 4 pro at $35) are a76/a55, so armv8.2, no PAC. rk3588 boards (rock 5b+, orange pi 5 ultra) are the same core class, and their prices ballooned: the orange pi 5 ultra 16 GB went from $125 to $309. ram prices pushed sbc prices up hard since late 2025 — the pi 5 16 GB went from $120 to $305 — so even "affordable" boards aren't.

> ![radxa cubie a7a](/images/radxa-cubie-a7a.webp)

_radxa cubie a7a — product photo, <https://docs.radxa.com/en/cubie/a7a>_

> ![orange pi 4 pro](/images/orange-pi-4-pro.webp)

_orange pi 4 pro — product photo, <http://www.orangepi.org/html/hardWare/computerAndMicrocontrollers/details/Orange-Pi-4-Pro.html>_

> ![rock 5b+](/images/rock-5b-plus.webp)

_rock 5b+ — product photo, <https://www.radxa.com/products/rock5/5bp/>_

> ![orange pi 5 ultra](/images/orange-pi-5-ultra.png)

_orange pi 5 ultra — product photo, <http://www.orangepi.org/html/hardWare/computerAndMicrocontrollers/details/Orange-Pi-5-Ultra.html>_

> ![raspberry pi 5](/images/raspberry-pi-5.png)

_raspberry pi 5 — product photo, <https://www.raspberrypi.com/products/raspberry-pi-5/>_

cheapest armv9 with PAC: the cix p1 family. radxa orion o6 launched at $200 for 8 GB, $240 for 16 GB, $300 for 32 GB, and since that last reply radxa opened the o6n — same p1 on a nano-itx board, 16 to 64 gb, with first listings putting 32 gb at $199. launch listings disagree with each other, and memory has only gone up since every launch figure above, so treat all of it as a floor, not a quote.

> ![radxa orion o6](/images/radxa-orion-o6.webp)

_radxa orion o6 — product photo, <https://www.radxa.com/products/orion/o6/>_

> ![radxa orion o6n](/images/radxa-orion-o6n.webp)

_radxa orion o6n — product photo, <https://www.radxa.com/products/orion/o6n/>_

but one thing i had wrong: "the readme only claims apple silicon hosts" isn't true any more, if it ever was. the [xnulinux](https://github.com/AFK-surf/xnulinux) readme's status section lists two setups, and the second is a nvidia dgx spark running bare-metal ubuntu 24.04 aarch64 — no apple silicon anywhere, xnu.ko loaded into an unmodified kernel, the macos 27 desktop on the other side of it. there's a community fork for jetson orin/thor too. so the non-apple arm64 migration isn't a hypothesis. the readme lists it as working, twice over.

> ![nvidia dgx spark](/images/nvidia-dgx-spark.jpg)

_nvidia dgx spark — product photo, <https://www.nvidia.com/en-us/products/workstations/dgx-spark/>_

> ![jetson orin](/images/jetson-orin.jpg)

_nvidia jetson orin (dev kit; the fork targets the orin/thor line) — product photo, <https://www.nvidia.com/en-us/autonomous-machines/embedded-systems/jetson-orin/>_

yes, you'd be porting it. but that's the part the project has already demonstrated the shape of: m1 is 16k pages, xnulinux runs 4k pages on the linux host, and the patched pmap and linux64 machine layer live in xnu-patches/, which is organised for exactly this class of change. the unknown left is narrower than i made it sound: does the hosted cpu layer behave on a720s. that's a question, not a wall — and it's a question you can only answer with a720s in front of you.

> ![apple m1](/images/apple-m1.jpg)

_apple m1 — chip photo, <https://www.apple.com/newsroom/2020/11/apple-unleashes-m1/>_

step back though. the board was never a bet on xnulinux. the deck sub has been building arm sbc decks for years — pi zero 2 w handhelds on 18650 cells, an orange pi 5 max deck with a 7-inch panel, half the threads asking for an sbc and getting told arm — and there's an older hackintosh-deck lineage building mac decks by contortion: a lattepanda alpha running hackintosh, big sur inside a steam deck, an actual m1 deck in a cnc shell. people already want the artifact; they pay apple prices or hack x86 to get it. xnulinux is the first build where the deck's linux host is the mac host. and the depot os wants an arm target regardless — same stow repo, different arch. on that ledger the £35–66 armv8.2 boards pay for themselves with xnulinux at zero contribution; no PAC means no macos personality on those, full stop. if you want to be the one answering the a720 question, that's the o6n — the readme's 16 gb floor met at armv9 prices that now start where a used m1 does.

> ![raspberry pi zero 2 w](/images/raspberry-pi-zero-2-w.png)

_raspberry pi zero 2 w — product photo, <https://www.raspberrypi.com/products/raspberry-pi-zero-2-w/>_

> ![orange pi 5 max](/images/orange-pi-5-max.png)

_orange pi 5 max — product photo, <http://www.orangepi.org/html/hardWare/computerAndMicrocontrollers/details/Orange-Pi-5-Max.html>_

> ![lattepanda alpha](/images/lattepanda-alpha.jpg)

_lattepanda alpha — product photo, <https://www.dfrobot.com/product-1728.html>_

> ![steam deck](/images/steam-deck.png)

_steam deck — photo, <https://commons.wikimedia.org/wiki/File:Steam_Deck_(front).png>_

the mac is still there, but it's a build-time dependency, not a run-time one. one rented weekend makes the system disk and the mac goes back; scripts/apple-kc/link.sh and docs/free-kc.md link the kernel collection from apple's ipsw on the machine running xnu.ko, which shrinks the weekend further.

so: if all you want is the cheapest unit of "will this work", a used 32 GB m1 pro/max is still the answer. i'm not walking that back. but the sbc search wasn't the wrong search — it was justified by the wrong thing. get the board for the deck and the depot port. test xnulinux on it because the hardware's already in front of you. the zero stays on tailscale duty either way.

> ![macbook pro 14 (m1 max)](/images/macbook-pro-m1-max.jpg)

_2021 14-inch macbook pro (m1 max generation) — photo, <https://commons.wikimedia.org/wiki/File:A_2021_14-inch_Silver_MacBook_Pro.jpg>_

> claude on the arm cyberdeck in 2026Q4
