export interface AboutWorkspaceSection {
  title: string
  description: string
}

export function getAboutWorkspaceContent(teamMode: boolean) {
  return {
    intro: teamMode
      ? 'Team 模式由浏览器界面、工作台服务端、SQLite、文件目录和 Worker 共同组成。默认运行在你的电脑或内部服务器上，不代表数据已经上传到云端。localhost 仅供本机使用；如需成员从各自电脑登录，请先通过左下角“部署工作台”查看部署路径并检测团队访问地址。'
      : 'Demo 使用同一套界面和 Skill manifest 展示任务如何流转。以下说明介绍工作台的正式运行结构；Demo 与 Team 的差异请先看上方说明。',
    demoNotice: teamMode ? null : 'Demo 是虚拟工作区：示例成员、项目、任务和成果预置在界面中，成员切换只是前端身份演示，不是真实登录或服务端权限隔离。演示数据主要保存在当前浏览器的 localStorage，清除浏览器数据、换浏览器或换设备不会自动同步。任务步骤可由浏览器模拟，本机服务可用时部分本地 Worker 也可能生成示例文件；这些结果不代表真实团队数据。Demo 不进行外部 API 连接检测，也不调用真实外部模型 API。',
    sections: [
      {
        title: '整体运行原理',
        description: '浏览器负责填写资料和展示状态，工作台服务端负责接收请求、校验身份与权限、保存数据并协调执行。任务不是只在当前页面中运行；正式 Team 模式下，刷新或重新打开页面后仍可从服务端读取进度。',
      },
      {
        title: '项目与权限结构',
        description: '工作台按“项目空间 → 任务 → 成果”组织信息。管理员可以管理全部项目和成员；普通成员只能访问被授权的项目。Team 模式由服务端根据登录会话和项目归属再次校验，不能只依赖前端隐藏按钮。',
      },
      {
        title: 'Skill Registry',
        description: 'Registry 保存 Skill 的版本化 manifest，用来描述名称、输入表单、工作流程、成果声明、额度估算和执行方式。任务创建时绑定具体版本，后续修改 Skill 名称或发布新版本，不会悄悄改变历史任务的定义。',
      },
      {
        title: '数据与文件存储',
        description: 'SQLite 保存账号、会话、项目权限、任务、队列、成果记录、额度、Provider 配置和 Skill 绑定；任务输入与成果文件保存在管理员配置的文件目录中。数据库记录和文件目录相互关联，但更换文件目录不会自动移动数据库或迁移已有文件。当前开源版默认使用本地存储，OSS 只是预留扩展方向。',
      },
      {
        title: 'API 与 Provider',
        description: 'Provider 是外部模型或服务的连接配置，包括接口地址、模型、密钥和限额。Skill 通过服务端绑定 Provider；浏览器只请求工作台自己的 API，由服务端读取加密保存的密钥并请求外部服务，密钥不会下发到页面。仅在 Team 模式完成真实配置和连接检测后，才表示外部 API 已接通。',
      },
      {
        title: 'Worker 与任务队列',
        description: '任务提交后先进入服务端队列，Worker 再通过租约领取并临时锁定任务，因此多个页面或多个 Worker 不应重复执行同一任务。Worker 根据 Skill 的定义运行本地程序或调用 Provider，写回进度和成果；完成后由服务端统一更新任务、成果记录和额度。服务重启后队列可恢复，Worker 不可用时任务会等待或按规则重试。',
      },
    ] satisfies AboutWorkspaceSection[],
    version: '0.3.0',
    license: 'AGPL-3.0-only',
  }
}
