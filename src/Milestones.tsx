import { useState, type ReactNode } from 'react'
import { DndContext, DragOverlay, PointerSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors } from '@dnd-kit/core'
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronRight, FolderPlus, GripVertical, Minus, Plus, X } from 'lucide-react'
import type { Goal, MiniGoal } from '../shared.ts'
import { Checkbox, formatTime } from './ui.tsx'

type Item = { key:string; id?:string; text:string; done:boolean; completedAt?:string|null; miniGoalId:string|null }
const key = () => Array.from(crypto.getRandomValues(new Uint32Array(4)),n=>n.toString(16)).join('-')
const blank = (miniGoalId:string|null):Item => ({key:key(), text:'',done:false,miniGoalId})
export function draftSteps(goal?:Goal):Item[] {
  return goal?.steps.length ? goal.steps.map(s=>({...s,key:s.id,done:!!s.completedAt,miniGoalId:s.miniGoalId ?? null})) : [blank(null)]
}
export const serializeSteps = (steps:Item[]) => steps.map(({id,text,done,miniGoalId})=>({id,text,done,miniGoalId}))

type Destination = {group:string|null; before?:string}
function Drop({id,to,children}:{id:string;to:Destination;children:ReactNode}) {
  const {setNodeRef,isOver}=useDroppable({id,data:to})
  return <div ref={setNodeRef} className={'miniDrop'+(isOver?' targeted':'')}>{children}</div>
}
function Handle({item,open,select,busy}:{item:Item;open:boolean;select:()=>void;busy?:boolean}) {
  const {attributes,listeners,setNodeRef,isDragging}=useDraggable({id:item.key,disabled:busy})
  return <button type="button" className="iconBtn grip" ref={setNodeRef} {...attributes} {...listeners}
    title="Drag or click to move" aria-label={'Move '+(item.text || 'milestone')} aria-expanded={open}
    disabled={busy} onClick={select} style={{opacity:isDragging?0.35:1}}><GripVertical size={18}/></button>
}
type Props = {steps:Item[]; groups:MiniGoal[]; zone:string; busy?:boolean; change:(items:Item[])=>void
  editGroups?:(groups:MiniGoal[])=>void; toggle?:(item:Item)=>void}

export function Milestones({steps,groups,change,editGroups,toggle,zone,busy}:Props) {
  const [closed,collapse]=useState<string[]>([])
  const [moving,select]=useState<string>()
  const [drag,dragging]=useState<string>()
  const sensors=useSensors(useSensor(PointerSensor,{activationConstraint:{distance:5}}))
  function expand(id:string|null) { collapse(prev=>prev.filter(v=>v!==id)) }
  function move(id:string,{group,before}:Destination) {
    const item=steps.find(s=>s.key===id)
    if (!item || busy || id===before) return
    const rest=steps.filter(s=>s!==item)
    const index=before ? rest.findIndex(s=>s.key===before) : rest.length
    rest.splice(index,0,{...item,miniGoalId:group})
    expand(group)
    change(rest)
  }
  function section(group:MiniGoal|null) {
    const id=group?.id ?? null
    const items=steps.filter(s=>s.miniGoalId===id)
    const count=items.filter(s=>s.done).length
    const complete=items.length>0 && count===items.length
    const hidden=!!group && closed.includes(group.id)
    const name=group?.title || 'Ungrouped'
    return <section className={group?'miniBox':'miniLoose'} key={id ?? ''}>
      {(group || groups.length>0) && <Drop id={'head:'+(id ?? '')} to={{group:id}}>
        <div className="miniHead">
          {group && <>
            <button type="button" className="iconBtn" aria-expanded={!hidden} aria-label={(hidden?'Expand ':'Collapse ')+name}
              onClick={()=>hidden?expand(id):collapse([...closed,group.id])}>
              {hidden?<ChevronRight size={17}/>:<ChevronDown size={17}/>}
            </button>
            <span role="checkbox" aria-readonly="true" aria-label={name+' progress'} aria-checked={complete?true:count?'mixed':false} className="checkbox">
              {complete?<Check size={14}/>:count?<Minus size={14}/>:null}
            </span>
          </>}
          {group && editGroups ? <input required maxLength={150} aria-label="Mini-goal name" value={group.title}
            onChange={e=>editGroups(groups.map(m=>m===group?{...m,title:e.target.value}:m))}/> :
            group ? <button type="button" className="miniTitle" aria-expanded={!hidden} onClick={()=>hidden?expand(id):collapse([...closed,group.id])}>{name}</button> : <b>{name}</b>}
          <small>{count}/{items.length}</small>
          {group && editGroups && <button type="button" className="iconBtn" aria-label={'Ungroup '+name} title="Remove group and keep milestones"
            onClick={()=>{change(steps.map(s=>s.miniGoalId===id?{...s,miniGoalId:null}:s));editGroups(groups.filter(m=>m!==group))}}><X size={16}/></button>}
        </div>
      </Drop>}
      {!hidden && <>
        {items.map((s,i)=>{
          const number=steps.indexOf(s)+1
          const patch=(fields:Partial<Item>)=>change(steps.map(v=>v===s?{...s,...fields}:v))
          return <Drop key={s.key} id={'row:'+s.key} to={{group:id,before:s.key}}>
            <div className="miniRow">
              <Handle item={s} open={moving===s.key} select={()=>select(moving===s.key?undefined:s.key)} busy={busy}/>
              <Checkbox checked={s.done} label={editGroups?'Complete milestone '+number:s.text}
                toggle={()=>toggle?toggle(s):patch({done:!s.done})}/>
              {editGroups ? <input required maxLength={150} placeholder={'Milestone '+number} value={s.text} onChange={e=>patch({text:e.target.value})}/> :
                <div className="miniText">{s.text}{s.completedAt && <small>{formatTime(s.completedAt,zone)}</small>}</div>}
              {editGroups && steps.length>1 && <button type="button" className="iconBtn" aria-label="Remove milestone" onClick={()=>change(steps.filter(v=>v!==s))}><X size={16}/></button>}
            </div>
            {moving===s.key && <div className="miniMove">
              <button type="button" className="iconBtn" aria-label="Move up" disabled={busy || i===0} onClick={()=>move(s.key,{group:id,before:items[i-1].key})}><ArrowUp size={16}/></button>
              <button type="button" className="iconBtn" aria-label="Move down" disabled={busy || i===items.length-1} onClick={()=>move(s.key,{group:id,before:items[i+2]?.key})}><ArrowDown size={16}/></button>
              {!!groups.length && <select aria-label="Move to mini-goal" disabled={busy} value={id ?? ''} onChange={e=>move(s.key,{group:e.target.value || null})}>
                <option value="">Ungrouped</option>{groups.map(m=><option key={m.id} value={m.id}>{m.title}</option>)}
              </select>}
            </div>}
          </Drop>
        })}
        <Drop id={'end:'+(id ?? '')} to={{group:id}}>
          {editGroups && steps.length<100 ? <button type="button" className="link miniAdd" onClick={()=>change([...steps,blank(id)])}><Plus size={15}/>{group?'Add milestone to '+name:'Add milestone'}</button> :
            !items.length && <small className="miniEnd">Drop milestones here</small>}
        </Drop>
      </>}
    </section>
  }
  return <div className="stepForm">
    <small>Drag the handles to reorder or tap one for move options.</small>
    <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={e=>{select(undefined);dragging(String(e.active.id))}}
      onDragCancel={()=>dragging(undefined)} onDragEnd={({active,over,delta,activatorEvent})=>{
        dragging(undefined)
        if(!over) return
        const to=over.data.current as Destination
        const y=(activatorEvent as PointerEvent).clientY+delta.y
        if(to.before && y>over.rect.top+over.rect.height/2) {
          const siblings=steps.filter(s=>s.miniGoalId===to.group)
          move(String(active.id),{group:to.group,before:siblings[siblings.findIndex(s=>s.key===to.before)+1]?.key})
        } else move(String(active.id),to)
      }}>
      {section(null)}
      {groups.map(section)}
      <DragOverlay dropAnimation={null}>{drag && <div className="miniGhost">{steps.find(s=>s.key===drag)?.text || 'Milestone'}</div>}</DragOverlay>
    </DndContext>
    {editGroups && groups.length<100 && <button type="button" className="secondary" onClick={()=>{
      const id=key()
      editGroups([...groups,{id,title:'Mini-goal '+(groups.length+1)}])
      if(steps.length===1 && !steps[0].text && !steps[0].miniGoalId) change([{...steps[0],miniGoalId:id}])
    }}><FolderPlus size={16}/>Add mini-goal</button>}
  </div>
}
