import {randomUUID} from 'node:crypto';
import {runtimeQuestions,runtimeAnswerValues} from '../shared/runtime-questions.mjs';

// Process-local: never rewrite the user's Codex configuration or change modes.
export const codexQuestionArgs=['-c','features.default_mode_request_user_input=true'];
export const questionGuidance='Only for a necessary user choice, call request_user_input (Codex) or AskUserQuestion (Claude). Options allow free text. Wait for the actual answer before dependent work. Keep explanatory lists as prose.';

export async function askRuntimeQuestion(ask,details,emit=()=>{}){
 const id='runtime-question-'+randomUUID(),questions=runtimeQuestions(details.questions);
 const questionText=questions.map(q=>[q.question,...q.options.map(o=>'• '+o.label)].join('\n')).join('\n\n');
 const base={id,kind:'tool',role:'system',activity:'runtimeQuestion',label:'userInput'};
 emit({...base,status:'waiting',text:questionText});
 try{
  const answer=await ask(details);
  const cancelled=answer===false;
  const text=questions.map((q,i)=>q.question+'\n'+(cancelled?'未回答 / Not answered':q.isSecret?'已回答私密问题 / Private answer submitted':runtimeAnswerValues(answer,q,i).join('\n'))).join('\n\n');
  emit({...base,status:cancelled?'cancelled':'completed',text});
  return answer;
 }catch(error){emit({...base,status:'cancelled',text:questionText});throw error;}
}
