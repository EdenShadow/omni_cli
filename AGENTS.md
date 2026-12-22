# Omni 发版约定

Omni 独立编号，与万物 Mac、Windows、Web 使用相同的进位规则。优先使用用户为 Omni 明确指定的目标版本，否则末段和中段满 100 进一位，例如 `0.3.99 → 0.4.0`、`1.99.99 → 2.0.0`。跳到 `2.0.0` 后，下一次常规升版为 `2.0.1`。

用 `npm run version:next` 预览，用 `npm run version:bump` 升版，指定跳版用 `npm run version:bump -- 2.0.0`。同一版只升一次，补包和重新发布沿用目标版本。
