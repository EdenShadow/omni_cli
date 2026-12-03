# Omni CLI 0.3.48

完整版 CLI 在接单回包丢失时会自动向万物服务端核对结果。同一任务只启动一次，等待确认期间取消会阻止任务启动。终端会记录接单、任务准备以及调用 Antigravity 的时间和任务 ID，便于定位问题。此恢复机制需要支持接单回执的万物服务端。

The full CLI retries an unconfirmed claim before starting the runtime. The updated Wanwu server recognizes the original claim and honors cancellation while the device is waiting. The CLI logs UTC timestamps and task IDs for claim, preparation, and Antigravity prompt dispatch. Omni Mini is included under the same release version.
