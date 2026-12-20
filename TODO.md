1. 需要允许配置环境变量，负责配置外部域名，并且禁用workers.dev的子域名来禁止，不过不清楚wrangler.toml是否支持
2. 还需要wrangler.toml默认开启observability
3. 多uuid解析，没有trim空格，需要检查这点，其他的可能也需要检查
