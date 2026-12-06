import {withoutInlineMedia} from './transcript-media.mjs';
import {redactSecrets,submissionCommandId,maskedSubmissionPreview,visibleUserText} from './conversation-privacy.mjs';
export const claudeNoResponseText = 'No response requested.';

export function normalizeClaudeMessage(item) {
  item = withoutInlineMedia(item);
  const content = item.message?.content;
  const blocks = Array.isArray(content)
    ? content
    : [
        {
          type: "text",
          text:
            typeof content === "string"
              ? content
              : JSON.stringify(item.message || item),
        },
      ];
  return {
    id: item.uuid || item.message?.id || crypto.randomUUID(),
    kind: "message",
    role:
      item.type === "user"
        ? "user"
        : item.type === "assistant"
          ? "assistant"
          : "system",
    text: blocks
      .map(
        (b) =>
          b.text ||
          (b.type === "tool_use"
            ? `${b.name}\n${JSON.stringify(b.input, null, 2)}`
            : b.type === "tool_result"
              ? typeof b.content === "string"
                ? b.content
                : JSON.stringify(b.content)
              : b.type === "thinking"
                ? b.thinking
                : JSON.stringify(b)),
      )
      .join("\n"),
    raw: item,
  };
}
export function normalizeClaudeItems(item, fallbackId) {
  item = withoutInlineMedia(item);
  const content = item.message?.content;
  if (item.type === 'assistant' && (item.message?.model === '<synthetic>' || item.isSynthetic === true)) {
    const text = typeof content === 'string' ? content :
      Array.isArray(content) && content.length === 1 && content[0].type === 'text' ? content[0].text : undefined;
    if (text?.trim() === claudeNoResponseText) return [];
  }
  if(item.type==='system'&&item.task_id&&!item.skip_transcript&&!item.ambient&&
    ['task_started','task_progress','task_notification'].includes(item.subtype)){
    const status=item.subtype==='task_notification'?item.status:'inProgress';
    return [{id:'claude-task:'+item.task_id,kind:'tool',role:'system',activity:item.subagent_type?'subagent':'task',
      label:item.subagent_type||'Task',status,text:item.summary||item.description||''}];
  }
  if (!['assistant','user'].includes(item.type)) return [];
  if (!Array.isArray(content)) return [{...normalizeClaudeMessage(item),...(fallbackId&&!item.uuid&&!item.message?.id?{id:fallbackId}:{})}];
  const base = item.uuid || item.message?.id || fallbackId || crypto.randomUUID();
  const submittedText = visibleUserText(content.filter(block=>block.type==='text').map(block=>block.text||'').join('\n'));
  const hideSubmission = item.type==='user' && redactSecrets(submittedText)!==submittedText;
  const commandId = item.type==='user' ? submissionCommandId(submittedText) : undefined;
  return content.flatMap((block,index) => {
    const common = {id:content.length === 1 ? base : base+':'+index, status:'completed'};
    if (block.type === 'text') return [{...common,...(commandId?{commandId}:{}),kind:'message',role:item.type,text:hideSubmission?'***':block.text,...(hideSubmission?{maskedPreview:maskedSubmissionPreview(submittedText)}:{})}];
    if (block.type === 'thinking') return block.thinking ? [{...common,kind:'tool',role:'system',activity:'reasoning',label:'思考摘要',text:block.thinking}] : [];
    if (block.type === 'tool_use') return [{...common,id:'claude-tool:'+block.id,kind:'tool',role:'system',label:block.name,
      status:'inProgress',command:block.input?.command,paths:[block.input?.file_path||block.input?.path].filter(Boolean),text:JSON.stringify(block.input,null,2)}];
    if (block.type === 'tool_result') return [{...common,id:'claude-tool:'+block.tool_use_id,kind:'tool',role:'system',status:block.is_error?'failed':'completed',output:typeof block.content==='string'?block.content:JSON.stringify(block.content)}];
    if (block.type === 'image') return [{...common,kind:'message',role:item.type,text:'[图片]'}];
    return [];
  });
}

// The SDK's persisted transcript separates a delegation from its tool result,
// sometimes by many pages. Only a synchronous Agent/Task result is portable.
export function claudeHistoryReader(rows){
  const delegates=new Set();
  for(const row of rows){
    if(row.type!=='assistant'||!Array.isArray(row.message?.content))continue;
    for(const block of row.message.content){
      if(block.type==='tool_use'&&['Agent','Task'].includes(block.name)&&!block.input?.run_in_background)delegates.add('claude-tool:'+block.id);
    }
  }
  return row=>normalizeClaudeItems(row).map(({raw,...item})=>{
    if(!delegates.has(item.id)||item.status!=='completed'||!Array.isArray(row.message?.content))return item;
    const block=row.message.content.find(b=>b.type==='tool_result'&&'claude-tool:'+b.tool_use_id===item.id);
    if(!block)return item;
    const chunks=typeof block.content==='string'?[block.content]:(block.content||[]).filter(b=>b.type==='text').map(b=>b.text);
    const text=chunks.filter(s=>typeof s==='string'&&!/^\s*agentId:/i.test(s)).join('\n').split(/\nagentId:/i)[0];
    return {...item,activity:'subagent',label:'Agent',subagentResult:text};
  });
}

// Match each streamed content block to its completed SDK envelope. A Claude
// message may contain thinking, text and multiple tools, each with its own delta.
export class ClaudeStream {
  constructor(){this.messages=new Map();this.current=new Map();this.tasks=new Map();}
  accept(message){
    if(message.type==='system'){
      if(!message.task_id)return [];
      if(message.subtype==='task_started')this.tasks.set(message.task_id,{hidden:!!(message.ambient||message.skip_transcript),subagent_type:message.subagent_type||(message.task_type==='local_agent'?'Agent':undefined)});
      const task=this.tasks.get(message.task_id);
      if(message.subtype==='task_notification')this.tasks.delete(message.task_id);
      return task?.hidden?[]:normalizeClaudeItems({...message,subagent_type:message.subagent_type||task?.subagent_type});
    }
    const channel=message.parent_tool_use_id||'',current=this.current.get(channel)||'';
    if(message.type!=='stream_event'){
      const items=normalizeClaudeItems(message).map(item=>channel&&item.role==='assistant'?{...item,phase:'commentary'}:item),state=this.messages.get(message.message?.id||current);
      if(message.type!=='assistant'||!state)return items;
      const content=message.message?.content;
      if(!Array.isArray(content))return items;
      const output=[];
      for(let index=0;index<content.length;index++){
        const block=content[index],normalized=normalizeClaudeItems({...message,message:{...message.message,content:[block]}});
        if(!normalized.length)continue;
        const candidate=[...state.blocks.values()].find(b=>!b.consumed&&b.type===block.type&&(block.type!=='tool_use'||b.toolId===block.id));
        const item=items[output.length];
        if(candidate){candidate.consumed=true;output.push({...item,replaceId:candidate.item.id,streaming:false});}
        else output.push(item);
      }
      return output;
    }
    const event=message.event;
    if(event.type==='message_start'){
      this.current.set(channel,event.message.id);this.messages.set(event.message.id,{blocks:new Map()});return [];
    }
    const state=this.messages.get(current);if(!state)return [];
    if(event.type==='content_block_start'){
      const block=event.content_block;
      const item=normalizeClaudeItems({type:'assistant',uuid:'claude-stream:'+current+':'+event.index,message:{content:[block]}})[0];
      // Empty reasoning blocks become visible once public thinking deltas arrive.
      const start=item|| (block.type==='thinking'?{id:'claude-stream:'+current+':'+event.index,kind:'tool',role:'system',activity:'reasoning',label:'思考摘要',text:''}:null);
      if(!start)return [];
      if(block.type==='tool_use')start.text='';
      start.status='inProgress';start.streaming=true;if(channel&&start.role==='assistant')start.phase='commentary';
      state.blocks.set(event.index,{type:block.type,toolId:block.id,item:start});return [start];
    }
    const block=state.blocks.get(event.index);if(!block)return [];
    if(event.type==='content_block_delta'){
      const delta=event.delta,part=delta.type==='text_delta'?delta.text:delta.type==='thinking_delta'?delta.thinking:delta.type==='input_json_delta'?delta.partial_json:null;
      if(typeof part!=='string')return [];
      block.item={...block.item,text:(block.item.text||'')+part};
      return [{...block.item,kind:'delta',text:part}];
    }
    if(event.type==='content_block_stop'){
      block.item={...block.item,status:block.type==='tool_use'?'inProgress':'completed',streaming:false};return [block.item];
    }
    return [];
  }
}
