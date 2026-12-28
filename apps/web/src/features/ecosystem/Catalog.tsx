import { CatalogActionButton } from "./catalog-action-button";
import { RestoreSubdepartments } from "./restore-subdepartments";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/shared/ui/tooltip";
import { RadioGroup, RadioGroupItem } from "@/shared/ui/radio-group";
import { CatalogArchiveDialog, EnterpriseRestoreDialog } from "./enterprise-archive";
import { ArchiveRestore } from "lucide-react";
import { containsPoint, holdDrag, reorderAnimation } from "@/shared/ui/hold-drag";
import { refreshEmployeeAssignmentViews } from "./employee-assignment-queries";
import { enterpriseEmployeesPage } from "./employee-scope";
import { TableColumnMenu, useTableColumns } from '@/shared/ui/table-column-menu';
import { ListHeader } from '@/shared/ui/list-header';
import { SelectField, Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/shared/ui/select';
import { ListPagination } from '@/shared/ui/list-pagination';
import {Fragment,useEffect,useRef,useState,type CSSProperties,type ReactNode,type PointerEvent} from 'react';
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {Link,Navigate,useLocation,useNavigate} from 'react-router-dom';
import {api,APIError,canManage,type Tenant,type EmployeeList} from '../../shared/api/client';
import {CatalogButton, CatalogInput, CatalogPanel, CatalogModal as Modal} from './catalog-ui';
import {ChevronDown, ChevronRight, GripVertical} from 'lucide-react';
import './catalog.css';
import {Table, TableHeader, TableBody, TableRow, TableHead, TableCell} from '@/shared/ui/table';
import {Badge} from '@/shared/ui/badge';
import {Button} from '@/shared/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/shared/ui/tabs';
import {ArrowRight, Building2, Plus} from 'lucide-react';
import type {components} from '../../shared/api/schema.gen';
import {Busy,ErrorMessage,ActionsMenu} from '../../shared/ui/components';

type Item=components['schemas']['CatalogItem'];
type ItemList=components['schemas']['CatalogList'];
type Assignment=components['schemas']['AssignmentView'];
type Assignments=components['schemas']['AssignmentList'];
type Kind='businesses'|'organizations';
type Dirty=(dirty:boolean)=>void;
const noop:Dirty=()=>{};
export type CatalogScope = Pick<Tenant, 'id' | 'name' | 'role'> & { version?: 'v2' };

function catalogPath(tenant: CatalogScope, path: string) {
 if (tenant.version !== 'v2') return `/api/v1/tenants/${tenant.id}${path}`;
 if (path.startsWith('/organizations')) {
  return `/api/v2/me${path.replace(/\/businesses(?=\/|\?|$)/, '/enterprises')}`;
 }
 return `/api/v2${path.replace(/^\/businesses/, '/enterprises')}`;
}

const catalogKey = (tenant: CatalogScope) => ['catalog', tenant.id, tenant.version ?? 'v1'];
const title=(kind:Kind)=>kind==='businesses'?'Предприятия':'Организации';
function useData<T>(tenant:CatalogScope,path:string,keepPrevious=false){return useQuery({queryKey:[...catalogKey(tenant),path],queryFn:({signal})=>api<T>(catalogPath(tenant,path),{signal}),placeholderData:(previous,previousQuery)=>keepPrevious&&previousQuery?.queryKey[1]===tenant.id&&previousQuery.queryKey[2]===(tenant.version??'v1')?previous:undefined})}
function useAction(tenant:CatalogScope){
 const client=useQueryClient();
 return useMutation({mutationFn:({path,method='POST',data,key}:{path:string;method?:string;data?:unknown;key?:string;successMessage?:string})=>api<Item>(catalogPath(tenant,path),{method,headers:key?{'Idempotency-Key':key}:undefined,body:data===undefined?undefined:JSON.stringify(data)}),onSuccess:async()=>{
  await client.invalidateQueries({queryKey:catalogKey(tenant)});
  if(tenant.version==='v2') await client.invalidateQueries({queryKey:['personal-ecosystem',tenant.id],exact:true});
 }});
}
function QueryError({error,retry}:{error:unknown;retry:()=>void}){return error?<><ErrorMessage error={error}/><CatalogButton className="button" onClick={retry}>Повторить</CatalogButton></>:null}

export function CatalogPage({tenant,kind,hasWorkplaces=false,onDirty=noop,employeeTab}:{employeeTab?:ReactNode;hasWorkplaces?:boolean;tenant:CatalogScope;kind:Kind;onDirty?:Dirty}){
 const location=useLocation(),id=location.pathname.split('/')[3];
 return <div className="enterprise-ui">{id?<CatalogCard employeeTab={employeeTab} key={`${kind}:${id}`} tenant={tenant} kind={kind} id={id} onDirty={onDirty}/>:<CatalogList hasWorkplaces={hasWorkplaces} key={kind} tenant={tenant} kind={kind} onDirty={onDirty}/>}</div>;
}
function CatalogList({tenant,kind,onDirty,hasWorkplaces}:{hasWorkplaces:boolean;tenant:CatalogScope;kind:Kind;onDirty:Dirty}){
 const navigate=useNavigate();const[search,setSearch]=useState(''),[status,setStatus]=useState('active'),[offset,setOffset]=useState(0),[creating,setCreating]=useState(false),[pageSize,setPageSize]=useState(25);
 const organization=kind==='organizations',singular=organization?'организацию':'предприятие',plural=organization?'организаций':'предприятий';
 const columnSettings = useTableColumns(kind);
 const statusColumn = { id: 'status', label: 'Состояние' };
 const toggleColumns = organization ? [{ id: 'inn', label: 'ИНН' }, statusColumn] : [statusColumn];
 const showInn = organization && !columnSettings.hidden.includes('inn');
 const showStatus = !columnSettings.hidden.includes('status');
 const query=useData<ItemList>(tenant,`/${kind}?status=${status}&limit=${pageSize}&offset=${offset}&search=${encodeURIComponent(search)}`,true),action=useAction(tenant);
 const emptyEnterpriseList = kind === 'businesses' && tenant.version === 'v2' && !search && offset === 0 &&
  status !== 'archived' && query.isSuccess && !query.isPlaceholderData && query.data.total === 0;
 const allPath = '/businesses?status=all&limit=1&offset=0&search=';
 const allEnterprises = useQuery({
  queryKey: [...catalogKey(tenant), allPath],
  queryFn: ({signal}) => api<ItemList>(catalogPath(tenant, allPath), {signal}),
  enabled: emptyEnterpriseList && status === 'active',
 });
 const noOwnedEnterprises = emptyEnterpriseList && (status === 'all' || allEnterprises.data?.total === 0);
 return <section className={kind==='businesses'?'catalog-directory':undefined}><div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between"><div className="min-w-0"><h1 className="tracking-tight">{title(kind)}</h1><p className="mt-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">{title(kind)} экосистемы «{tenant.name}»</p></div>{canManage(tenant.role)&&<Button onClick={()=>setCreating(true)}><Plus/>Добавить {singular}</Button>}</div>
 <CatalogPanel size="sm" className="enterprise-list">
  <div className="pt-(--card-spacing)">
   <ListHeader
    title={`Список ${plural}`}
    description={query.data ? `Всего ${plural}: ${query.data.total}` : `Поиск и управление ${organization ? 'организациями' : 'предприятиями'}`}
    search={search}
    searchLabel={`Поиск ${plural}`}
    placeholder={organization ? 'Наименование или ИНН' : 'Наименование'}
    onSearchChange={value => { setSearch(value); setOffset(0); }}
    filters={
     <div className="flex items-center gap-2">
      <ArchiveFilter variant="default" value={status} onChange={value => { setStatus(value); setOffset(0); }} />
      <div className={organization ? "hidden sm:block" : undefined}>
       <TableColumnMenu columns={toggleColumns} {...columnSettings} />
      </div>
     </div>
    }
   />
  </div>
 <QueryError error={query.error} retry={()=>void query.refetch()}/>{query.isPending?<Busy/>:query.data&&<><Table className={kind==='organizations'?"hidden table-fixed sm:table":"table-fixed"}><TableHeader><TableRow><TableHead>Наименование</TableHead>{showInn&&<TableHead className="w-28 sm:w-36">ИНН</TableHead>}{showStatus&&<TableHead className="w-24 sm:w-28">Состояние</TableHead>}<TableHead className="w-10 sm:w-12"><span className="sr-only">Карточка</span></TableHead></TableRow></TableHeader><TableBody>{query.data.items.map(item=><TableRow key={item.id}><TableCell className="whitespace-normal"><Link className="flex items-center gap-3 font-medium hover:text-primary" to={`/ecosystem/${kind}/${item.id}`}><Building2 className="hidden size-8 shrink-0 rounded-lg bg-muted p-1.5 text-muted-foreground sm:block"/><span className="min-w-0 break-words [overflow-wrap:anywhere]">{item.name}</span></Link></TableCell>{showInn&&<TableCell className="tabular-nums whitespace-normal break-all">{item.inn}</TableCell>}{showStatus&&<TableCell><CatalogStatusBadge archived={item.archived}/></TableCell>}<TableCell><Button variant="ghost" size="icon-sm" render={<Link to={`/ecosystem/${kind}/${item.id}`} aria-label={`Открыть ${singular} ${item.name}`}/>}><ArrowRight/></Button></TableCell></TableRow>)}</TableBody></Table>{kind==='organizations'&&<div className="sm:hidden">{query.data.items.map(item=><div key={item.id} className="flex items-center gap-3 border-b px-4 py-3"><div className="min-w-0 flex-1"><Link className="font-medium break-words [overflow-wrap:anywhere] hover:text-primary" to={`/ecosystem/organizations/${item.id}`}>{item.name}</Link><p className="mt-1 text-xs text-muted-foreground tabular-nums">ИНН {item.inn}</p><CatalogStatusBadge archived={item.archived} className="mt-2"/></div><Button variant="ghost" size="icon-sm" render={<Link to={`/ecosystem/organizations/${item.id}`} aria-label={`Открыть организацию ${item.name}`}/>}><ArrowRight/></Button></div>)}</div>}{!query.data.items.length&&<p className="empty">{noOwnedEnterprises ? <>
  У вас пока нет собственных предприятий
  {hasWorkplaces && <Link className="mt-2 block text-primary underline" to="/ecosystem/structure">Перейти к местам работы</Link>}
 </> : search?'Ничего не найдено':status==='archived'?'Архив пуст':'Список пока пуст'}</p>}{query.data.items.length>0&&<ListPagination keepFooterVisible pageIndex={Math.floor(offset/pageSize)} pageSize={pageSize} pageCount={Math.ceil(query.data.total/pageSize)} fetching={query.isFetching} pageSizeLabel={`Количество ${plural} на странице`} onPageChange={page=>setOffset(page*pageSize)} onPageSizeChange={size=>{setPageSize(size);setOffset(0)}}/>}</>}
 </CatalogPanel>{creating&&<NameDialog title={`Добавить ${singular}`} organization={organization} onDirty={onDirty} onClose={()=>setCreating(false)} onSave={async(data,key)=>{const item=await action.mutateAsync({path:`/${kind}`,data,key});onDirty(false);setCreating(false);navigate(`/ecosystem/${kind}/${item.id}`)}}/>}</section>;
}
function CatalogStatusBadge({ archived, className = "", label }: { archived: boolean; className?: string; label?: string }) {
 const colors = archived
  ? "bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300"
  : "bg-green-50 text-green-700 dark:bg-green-950 dark:text-green-300";

 return <Badge variant="secondary" className={`${colors} ${className}`}>{label ?? (archived ? "В архиве" : "Действует")}</Badge>;
}

function Pages({total,offset,onChange}:{total:number;offset:number;onChange:(n:number)=>void}){return <div className="pagination"><span>Всего: {total}</span><div><CatalogButton className="button" disabled={!offset} onClick={()=>onChange(Math.max(0,offset-25))}>Назад</CatalogButton><span>{Math.floor(offset/25)+1}</span><CatalogButton className="button" disabled={offset+25>=total} onClick={()=>onChange(offset+25)}>Далее</CatalogButton></div></div>}
export function ArchiveFilter({value,onChange,disabled,variant='compact'}:{value:string;onChange:(s:string)=>void;disabled?:boolean;variant?:'compact'|'default'|'inline'}){
 const items=[{value:'active',label:'Действующие'},{value:'archived',label:'Архив'},{value:'all',label:'Все'}];
 const standard=variant!=='compact';
 const options=items.map(item=><SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>);
 const select=<Select disabled={disabled} items={items} value={value} onValueChange={next=>{if(next)onChange(next)}}>
  <SelectTrigger size={standard?'default':'sm'} className={variant==='inline'?'w-fit data-[size=default]:h-8':standard?'w-fit data-[size=default]:h-8 aria-expanded:opacity-0':'w-40'} aria-label="Состояние">{standard?<span className="grid"><SelectValue className="col-start-1 row-start-1"/>{items.map(item=><span key={item.value} aria-hidden="true" className="invisible col-start-1 row-start-1">{item.label}</span>)}</span>:<SelectValue/>}</SelectTrigger>
  <SelectContent align="start" alignItemWithTrigger={variant==='default'} collisionAvoidance={variant==='inline'?{side:'none'}:undefined}>{standard?<SelectGroup>{variant==='default'&&<SelectLabel>Состояние</SelectLabel>}{options}</SelectGroup>:options}</SelectContent>
 </Select>;
 return standard?select:<label className="field">Состояние{select}</label>;
}
export function NameDialog({title:heading,initial,organization=false,onDirty=noop,onSave,onClose}:{title:string;initial?:Item;organization?:boolean;onDirty?:Dirty;onSave:(data:{name:string;inn?:string},key:string)=>Promise<void>;onClose:()=>void}){
 const[name,setName]=useState(initial?.name||''),[inn,setInn]=useState(initial?.inn||''),[error,setError]=useState<unknown>(),[saving,setSaving]=useState(false);
 // Retry the same payload with its original key, including after an edit is undone.
 const keys=useRef(new Map<string,string>());
 async function save(){
  const data={name:name.trim(),...(organization?{inn}:{})};
  const payload=JSON.stringify(data);
  const key=keys.current.get(payload)??crypto.randomUUID();
  keys.current.set(payload,key);
  setSaving(true);
  setError(undefined);
  try{await onSave(data,key)}catch(err){setError(err)}finally{setSaving(false)}
 }
 const[innError,setInnError]=useState<Error>();
 const displayedInnError=innError||(error instanceof APIError&&error.code==='invalid_inn'?error:undefined);
 const dirty=name!==(initial?.name||'')||inn!==(initial?.inn||'');
 useEffect(()=>{onDirty(dirty);return()=>onDirty(false)},[dirty,onDirty]);
 const [discard,setDiscard]=useState(false);
 const close=()=>{if(saving)return;if(!dirty)onClose();else setDiscard(true)};
 return <><Modal title={heading} onClose={close}><form onSubmit={e=>{e.preventDefault();void save()}}><div className="field"><label htmlFor="catalog-name">Наименование</label><CatalogInput id="catalog-name" autoFocus required maxLength={200} value={name} onChange={e=>{setName(e.target.value);if(!organization)setError(undefined)}}/></div>{organization&&<div className="field"><label htmlFor="catalog-inn">ИНН</label><CatalogInput id="catalog-inn" required inputMode="numeric" pattern="([0-9]{10}|[0-9]{12})" maxLength={12} value={inn} onChange={e=>{setInn(e.target.value);setInnError(undefined);if(error instanceof APIError&&error.code==='invalid_inn')setError(undefined)}} onInvalid={e=>{e.preventDefault();setError(undefined);setInnError(new Error('Введите без пробелов: 10 цифр для юридического лица или 12 для ИП.'));e.currentTarget.focus()}} aria-invalid={!!displayedInnError} aria-describedby={displayedInnError?"inn-error":"inn-help"}/>{!displayedInnError&&<small id="inn-help">Введите без пробелов: 10 цифр для юридического лица или 12 для ИП. Проверяется контрольная сумма ИНН.</small>}{displayedInnError&&<div id="inn-error"><ErrorMessage error={displayedInnError}/></div>}</div>}<ErrorMessage error={displayedInnError?undefined:error}/><div className="form-actions"><CatalogButton className="button primary" disabled={saving||!name.trim()}>{saving?'Сохраняем…':'Сохранить'}</CatalogButton><CatalogButton type="button" className="button" disabled={saving} onClick={close}>Отмена</CatalogButton></div></form></Modal>{discard&&<Modal confirmation title="Отменить изменения?" onClose={()=>setDiscard(false)}><p>Несохранённые изменения будут потеряны.</p><div className="form-actions"><CatalogButton className="button danger" onClick={onClose}>Отменить</CatalogButton><CatalogButton className="button" onClick={()=>setDiscard(false)}>Продолжить редактирование</CatalogButton></div></Modal>}</>;
}
function ArchiveDialog({name,department,onSave,onClose}:{name:string;department?:boolean;onSave:()=>Promise<void>;onClose:()=>void}){
 const[error,setError]=useState<unknown>(),[saving,setSaving]=useState(false);
 if(department) return <CatalogArchiveDialog department name={name} close={onClose} save={onSave}/>;
 return <Modal confirmation title="Архивировать?" onClose={()=>{if(!saving)onClose()}}><p>«{name}» и вложенная структура исчезнут из рабочих списков. Назначения сотрудников и связи сохранятся. Объект можно восстановить из архива.</p><ErrorMessage error={error}/><div className="form-actions"><CatalogButton className="button danger" disabled={saving} onClick={async()=>{setSaving(true);try{await onSave()}catch(err){setError(err)}finally{setSaving(false)}}}>Архивировать</CatalogButton><CatalogButton className="button" disabled={saving} onClick={onClose}>Отмена</CatalogButton></div></Modal>;
}
function CatalogCard({ tenant, kind, id, onDirty, employeeTab }: { employeeTab?: ReactNode; tenant: CatalogScope; kind: Kind; id: string; onDirty: Dirty }) {
  const path = `/${kind}/${id}`;
  const query = useData<Item>(tenant, path);
  const action = useAction(tenant);
  const { state } = useLocation();
  const [tab, setTab] = useState(state?.enterpriseTab === 'organizations' ? 'organizations' : 'departments');
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<'edit' | 'archive' | 'restore'>();
  const client = useQueryClient();
  async function changeEnterpriseState(operation: 'archive' | 'restore', data?: components['schemas']['WorkEnterpriseRestore'], key?: string) {
    await action.mutateAsync({ path: path + '/' + operation, data, key });
    await Promise.all([
      refreshEmployeeAssignmentViews(client, id),
      client.invalidateQueries({ queryKey: ['employee-access', tenant.id, id] }),
      client.invalidateQueries({ queryKey: ['employee-filter-options', tenant.id] }),
    ]);
  }
  if (query.isPending) return <Busy />;
  if (tenant.version === 'v2' && query.error instanceof APIError && query.error.code === 'onboarding_required') {
    return <Navigate to="/ecosystem/structure" replace />;
  }
  if (query.error || !query.data) return <QueryError error={query.error} retry={() => void query.refetch()} />;

  const item = query.data;
  const organization = kind === 'organizations';
  const enterprise = !organization && tenant.version === 'v2';
  return (
    <section>
      <Link className="back" to={`/ecosystem/${kind}`}>← {title(kind)}</Link>
      <div className="grid min-w-0 gap-2">
        <div className="section-heading catalog-entity-heading">
          <div className="min-w-0 flex-1">
            <h1>{item.name}</h1>
            {organization && <p>ИНН {item.inn}</p>}
            {item.archived && <CatalogStatusBadge archived label="В архиве · Только просмотр" />}
          </div>
          {canManage(tenant.role) && (
            <div className="catalog-actions">
              {item.archived ? (
                <CatalogActionButton action="restore" label="Восстановить" onClick={() => setDialog('restore')} />
              ) : (
                <>
                  <CatalogActionButton
                    action={organization ? 'edit' : 'update'}
                    label={organization ? 'Редактировать' : 'Переименовать'}
                    onClick={() => setDialog('edit')}
                  />
                  <CatalogActionButton action="archive" label="В архив" onClick={() => setDialog('archive')} />
                </>
              )}
            </div>
          )}
        </div>
        {organization ? <RelationPanel tenant={tenant} item={item} kind={kind} /> : (
          <Tabs value={employeeTab ? 'employees' : tab} onValueChange={(value) => {
            if (value === 'employees' && enterprise) navigate(enterpriseEmployeesPage(id), { state: { enterpriseTab: value } });
            else if (employeeTab) navigate(`/ecosystem/businesses/${id}`, { state: { enterpriseTab: value } });
            else setTab(String(value));
          }}>
            <TabsList aria-label="Карточка предприятия">
              <TabsTrigger value="departments" autoFocus={state?.enterpriseTab === "departments"}>Отделы</TabsTrigger>
              <TabsTrigger value="employees" autoFocus={state?.enterpriseTab === "employees"}>Сотрудники</TabsTrigger>
              <TabsTrigger value="organizations" autoFocus={state?.enterpriseTab === "organizations"}>Организации</TabsTrigger>
            </TabsList>
            <TabsContent value="departments">
              <DepartmentTree key={item.id} tenant={tenant} business={item} onDirty={onDirty} />
            </TabsContent>
            <TabsContent value="employees">
              {enterprise ? employeeTab : <AssignmentPanel tenant={tenant} business={item} />}
            </TabsContent>
            <TabsContent value="organizations"><RelationPanel tenant={tenant} item={item} kind={kind} /></TabsContent>
          </Tabs>
        )}
      </div>
      {enterprise && dialog === 'restore' && (
        <EnterpriseRestoreDialog key={id} id={id} name={item.name} close={() => setDialog(undefined)}
          save={(data, key) => changeEnterpriseState('restore', data, key)} />
      )}
      {enterprise && dialog === 'archive' && (
        <CatalogArchiveDialog name={item.name} close={() => setDialog(undefined)}
          save={() => changeEnterpriseState('archive')} />
      )}
      {(dialog === 'edit' || (!enterprise && dialog === 'restore')) && (
        <NameDialog
          title={dialog === 'restore' ? 'Восстановить: проверьте наименование' : organization ? 'Изменить организацию' : 'Переименовать предприятие'}
          initial={item}
          organization={organization && dialog === 'edit'}
          onDirty={onDirty}
          onClose={() => setDialog(undefined)}
          onSave={async data => {
            await action.mutateAsync({ path: dialog === 'restore' ? path + '/restore' : path, method: dialog === 'restore' ? 'POST' : 'PATCH', data });
            setDialog(undefined);
          }}
        />
      )}
      {!enterprise && dialog === 'archive' && (
        <ArchiveDialog name={item.name} onClose={() => setDialog(undefined)} onSave={async () => {
          await action.mutateAsync({ path: path + '/archive' });
          setDialog(undefined);
        }} />
      )}
    </section>
  );
}

export function departmentRows(all:Item[],status:string,collapsed:Set<string>){
 const byId=new Map(all.map(d=>[d.id,d])),children=new Map<string|null,Item[]>();
 for(const item of all){const parent=item.parentId||null,list=children.get(parent)||[];list.push(item);children.set(parent,list)}
 for(const list of children.values())list.sort((a,b)=>a.position-b.position||a.id.localeCompare(b.id));
 const visible=new Set(all.filter(d=>status==='all'||d.effectiveArchived===(status==='archived')).map(d=>d.id));
 type Row={item:Item;depth:number;parentId:string|null;hiddenParentPath:string;last:boolean;guides:number[];hasChildren:boolean};
 const rows:Row[]=[],rendered=new Map<string,Row>(),stack=[...(children.get(null)||[])].reverse();
 // Keep traversal iterative, including when a filter hides intermediate parents.
 while(stack.length){
  const item=stack.pop()!;
  if(visible.has(item.id)){
   const parent=item.parentId?rendered.get(item.parentId):undefined;
   const names:string[]=[],seen=new Set<string>();let parentId=item.parentId;
   if(parentId&&!visible.has(parentId))while(parentId&&!seen.has(parentId)){seen.add(parentId);const p=byId.get(parentId);if(!p)break;names.unshift(p.name);parentId=p.parentId}
   const row:Row={item,depth:parent?parent.depth+1:0,parentId:parent?.item.id||null,hiddenParentPath:names.length===1 ? `В составе отдела «${names[0]}»` : names.map(name=>`«${name}»`).join(' → '),last:true,guides:[],hasChildren:children.get(item.id)?.some(child=>visible.has(child.id))??false};
   rows.push(row);rendered.set(item.id,row);
  }
  if(!visible.has(item.id)||!collapsed.has(item.id))for(const child of [...(children.get(item.id)||[])].reverse())stack.push(child);
 }
 const lastChild=new Map<string|null,Row>();for(const row of rows){const previous=lastChild.get(row.parentId);if(previous)previous.last=false;lastChild.set(row.parentId,row)}
 for(const row of rows){let parent=row.parentId?rendered.get(row.parentId):undefined;while(parent){if(parent.depth>0&&!parent.last)row.guides.push(parent.depth);parent=parent.parentId?rendered.get(parent.parentId):undefined}}
 return {rows,ordered:(parent:string|null)=>children.get(parent)||[]};
}

function DepartmentTree({tenant,business,onDirty}:{tenant:CatalogScope;business:Item;onDirty:Dirty}){
 const client=useQueryClient();
 const[status,setStatus]=useState(business.archived?'all':'active'),[expanded,setExpanded]=useState<Set<string>>(new Set()),[dragging,setDragging]=useState(''),[drop,setDrop]=useState<{id:string;zone:string}>();
 const[dialog,setDialog]=useState<{type:'create'|'rename'|'restore'|'archive'|'move'|'employees';item?:Item;parentId?:string}>();
 const query=useData<ItemList>(tenant,`/businesses/${business.id}/departments?status=all`),action=useAction(tenant);
 useEffect(()=>{setStatus(business.archived?'all':'active')},[business.archived]);
 const all=query.data?.items||[],byId=new Map(all.map(d=>[d.id,d])),manage=canManage(tenant.role)&&!business.archived;
 const canMove=manage&&all.filter(item=>!item.effectiveArchived).length>1;
 const[preview,setPreview]=useState<Item[]|null>(null);
 const hold=useRef<(()=>void)|null>(null);
 const toggleBranch=(id:string)=>setExpanded(old=>{
  const next=new Set(old);
  if(next.has(id))next.delete(id);
  else next.add(id);
  return next;
 });
 // Keep the displayed order until React Query has delivered the result and refreshed tree.
 useEffect(()=>{
  if(!dragging&&!action.isPending)setPreview(null);
 },[dragging,action.isPending]);
 useEffect(()=>()=>hold.current?.(),[business.id,status]);
 const displayedCollapsed=new Set(all.filter(d=>!expanded.has(d.id)||d.id===dragging).map(d=>d.id));
 const {rows,ordered}=departmentRows(preview||all,status,displayedCollapsed);
 const siblings=(d:Item)=>ordered(d.parentId||null).filter(x=>!x.effectiveArchived);
 function revealParent(parentId?:string|null){
  if(!parentId)return;
  const path=new Set<string>();
  for(let id:string|undefined|null=parentId;id&&!path.has(id);id=byId.get(id)?.parentId)path.add(id);
  setExpanded(old=>new Set([...old,...path]));
 }
 const move=async(d:Item,parentId:string|null,beforeId:string|null)=>{
  await action.mutateAsync({
  path:`/businesses/${business.id}/departments/${d.id}/move`,
  data:{parentId,beforeId},
  successMessage:`Отдел «${d.name}» перемещён`,
  });
  revealParent(parentId);
 };
 const notice=action.isSuccess&&!query.error?action.variables.successMessage:undefined;
 const attempt=(work:()=>Promise<unknown>)=>{void work().catch(()=>{/* Mutation error remains visible until the next attempt. */})};
 const isWithin=(id:string,parent:string)=>{const seen=new Set<string>();let current:string|null|undefined=id;while(current&&!seen.has(current)){if(current===parent)return true;seen.add(current);current=byId.get(current)?.parentId}return false};
 const holdRow=(event:PointerEvent<HTMLElement>,source:Item)=>{
  const target=event.target as HTMLElement;
  const immediate=!!target.closest('[data-department-grip]');
  if(event.button!==0||!event.isPrimary||!canMove||source.effectiveArchived||action.isPending||!event.currentTarget.contains(target))return;
  if(!immediate&&target.closest('button,a,input,[role="menuitem"]'))return;
  hold.current?.();
  const row=event.currentTarget;
  const tree=row.closest<HTMLElement>('.department-tree')!;
  const viewport=tree.closest<HTMLElement>('.department-tree-scroll')!;
  const animation=reorderAnimation();
  const inside=(e:globalThis.PointerEvent)=>{
   if(containsPoint(tree,e)&&containsPoint(viewport,e))return true;
   // Extend the last drop zone without adding and removing space in the document.
   const bounds=tree.getBoundingClientRect(),clip=viewport.getBoundingClientRect();
   return e.clientX>=Math.max(bounds.left,clip.left)&&e.clientX<Math.min(bounds.right,clip.right)
    &&e.clientY>=bounds.bottom&&e.clientY<bounds.bottom+56;
  };
  let destination:{parentId:string|null;beforeId:string|null}|null=null;
  let lastTarget='';
  let targetY=0;
  const reset=()=>{
   animation.stop();
   destination=null;
   lastTarget='';
   setPreview(null);
   setDrop(undefined);
  };
  const originalRoots=ordered(null).filter(d=>d.id!==source.id&&!d.effectiveArchived);
  const original=siblings(source);
  const nextId=original[original.findIndex(d=>d.id===source.id)+1]?.id??null;
  const update=(e:globalThis.PointerEvent)=>{
   if(!inside(e))return reset();
   if(lastTarget&&Math.abs(e.clientY-targetY)<6)return;
   // Measure the stationary parent so an animated row cannot move its own drop zone.
   const elements=Array.from(tree.querySelectorAll<HTMLElement>('[data-department-id]'));
   const boxes=elements.map(el=>({
    item:byId.get(el.dataset.departmentId!)!,
    top:el.parentElement!.getBoundingClientRect().top+el.offsetTop,
    height:el.offsetHeight,
   }));
   const boundary = Array.from(tree.querySelectorAll<HTMLElement>('[data-after-branch]'))
    .find(el => containsPoint(el,e));
   const branch = boundary ? byId.get(boundary.dataset.afterBranch!) :
    e.clientY>=tree.getBoundingClientRect().bottom
     ? originalRoots.at(-1) : undefined;
   const under=boxes.find(box=>e.clientY>=box.top&&e.clientY<=box.top+box.height);
   // The blank row is the current insertion position. Keep it when releasing here.
   if(!branch&&under&&isWithin(under.item.id,source.id))return;
   const distance=(box:typeof boxes[number])=>Math.max(box.top-e.clientY,e.clientY-box.top-box.height,0);
   const hit=under??boxes.filter(box=>!isWithin(box.item.id,source.id))
    .reduce<(typeof boxes)[number]|undefined>((best,box)=>!best||distance(box)<distance(best)?box:best,undefined);
   if(!hit||(branch??hit.item).effectiveArchived)return reset();
   const item=branch??hit.item;
   const fraction=(e.clientY-hit.top)/hit.height;
   const zone=branch?'after':fraction<.25?'before':fraction>.75?'after':'inside';
   const signature=item.id+zone;
   if(signature===lastTarget)return;
   const parentId=zone==='inside'?item.id:(item.parentId??null);
   if(parentId&&isWithin(parentId,source.id))return reset();
   lastTarget=signature;
   targetY=e.clientY;
   // The server orders active siblings only, even when the archive is visible.
   const peers=ordered(parentId).filter(d=>!d.effectiveArchived&&d.id!==source.id);
   const index=zone==='inside'?peers.length:peers.findIndex(d=>d.id===item.id)+(zone==='after'?1:0);
   destination={parentId,beforeId:peers[index]?.id??null};
   peers.splice(index,0,source);
   const positions=new Map(peers.map((d,i)=>[d.id,i]));
   animation.run(elements,()=>{
    setPreview(all.map(d=>d.id===source.id?{...d,parentId,position:index}:
     positions.has(d.id)?{...d,position:positions.get(d.id)!}:d));
    setDrop({id:item.id,zone});
   });
  };
  hold.current=holdDrag(event,row,{
   immediate,
   returnOutline:viewport,
   start(){
    setDragging(source.id);
    const ghost=document.createElement('div');
    ghost.className='enterprise-ui department-drag-preview';
    const clone=row.cloneNode(true) as HTMLElement;
    const toggle=clone.querySelector<HTMLElement>('[aria-expanded="true"]');
    if(toggle){
     toggle.setAttribute('aria-expanded','false');
     const icon=toggle.querySelector<SVGElement>('svg');
     if(icon)icon.style.transform='rotate(-90deg)';
    }
    clone.style.minWidth='0';
    ghost.append(clone);
    return ghost;
   },
   move(e){
    if(inside(e)){
     const bounds=viewport.getBoundingClientRect();
     if(e.clientY<bounds.top+32)viewport.scrollBy(0,-8);
     else if(e.clientY>bounds.bottom-32)viewport.scrollBy(0,8);
     if(e.clientY<70)window.scrollBy(0,-8);
     else if(e.clientY>innerHeight-70)window.scrollBy(0,8);
    }
    update(e);
   },
   finish(release){
    animation.stop();
    setDragging('');
    setDrop(undefined);
    const target=destination;
    if(!release||!inside(release)||!target||
       (target.parentId===(source.parentId??null)&&target.beforeId===nextId)){
     setPreview(null);
     return;
    }
    attempt(()=>move(source,target.parentId,target.beforeId));
   },
  });
 };
 const targetName=drop&&byId.get(drop.id)?.name;
 const positionLabel=drop?.zone==='inside'?'В отдел':drop?.zone==='after'?'После отдела':'Перед отделом';
 return <CatalogPanel className="panel catalog-panel department-panel">
 <div className="department-toolbar">
  <div className="flex items-center gap-1.5 text-muted-foreground">
   <span className="department-status-label">Состояние:</span>
   <ArchiveFilter variant="inline" value={status} onChange={setStatus}/>
  </div>
  {manage&&status!=='archived'&&<CatalogButton className="button primary" onClick={()=>setDialog({type:'create'})}>Добавить отдел</CatalogButton>}
 </div>
 <QueryError error={query.error} retry={()=>void query.refetch()}/><ErrorMessage error={action.error}/>
 {query.isPending?<Busy/>:!rows.length?<p className="empty">{status==='archived'?'В архиве нет отделов':'Отделов пока нет'}</p>:<div className="department-tree-scroll" data-status={status} role="region" aria-label="Дерево отделов" tabIndex={0}><ul className="department-tree" aria-label="Иерархия отделов" style={{'--max-depth':rows.reduce((max,row)=>Math.max(max,row.depth),0)} as CSSProperties}>{rows.map(({item:d,depth,last,guides,hasChildren,hiddenParentPath},rowIndex)=>{
 const active=manage&&!d.effectiveArchived,peers=siblings(d),index=peers.findIndex(x=>x.id===d.id),parent=d.parentId?byId.get(d.parentId):undefined;
 // The last visible descendant ends one or more expanded branches.
 const ends:Item[]=[];
 if(dragging) {
  let ancestor=d.parentId?byId.get(d.parentId):undefined;
  const nextDepth=rows[rowIndex+1]?.depth??0;
  for(let level=depth-1;ancestor&&level>=nextDepth;level--){
   if(!ancestor.effectiveArchived&&!isWithin(ancestor.id,dragging))ends.push(ancestor);
   ancestor=ancestor.parentId?byId.get(ancestor.parentId):undefined;
  }
 }
 const moving=d.id===dragging;
 return <Fragment key={d.id}><li className={`department-node ${moving?'department-node-moving':''}`} style={{'--depth':depth} as CSSProperties}>
 {guides.map(level=><span key={level} className="department-guide" aria-hidden="true" style={{'--guide-level':level} as CSSProperties}/>)}
 {depth>0&&<span className={`department-branch${last?' last':''}`} aria-hidden="true"/>}{hasChildren&&!displayedCollapsed.has(d.id)&&<span className="department-stem" aria-hidden="true"/>}
 <div data-department-id={d.id} data-expandable={hasChildren||undefined}
  className={`department-row ${moving?'department-insertion':''} ${drop?.id===d.id?'drop-'+drop.zone:''}`}
  onPointerDown={event=>holdRow(event,d)}
  onClick={event=>{
   const target=event.target as HTMLElement;
   if(!hasChildren||!event.currentTarget.contains(target)||target.closest('button,a,input'))return;
   toggleBranch(d.id);
  }}>
 <div className="department-title">
 {hasChildren?<CatalogButton type="button" className="icon-button department-toggle" aria-label={`${displayedCollapsed.has(d.id)?'Развернуть':'Свернуть'} ${d.name}`}
  aria-expanded={!displayedCollapsed.has(d.id)} onClick={()=>toggleBranch(d.id)}>
  {displayedCollapsed.has(d.id)?<ChevronRight size={16}/>:<ChevronDown size={16}/>}
 </CatalogButton>:null}
 {d.effectiveArchived ? <div className="min-w-0 flex-1"><strong className="block">{d.name}</strong>{hiddenParentPath&&<small className="text-muted-foreground department-parent-path">{hiddenParentPath}</small>}</div> : <strong>{d.name}</strong>}
 {active&&canMove&&<Button type="button" variant="ghost" size="icon-sm" data-department-grip=""
  className="touch-none cursor-grab text-muted-foreground hover:text-foreground active:cursor-grabbing"
  disabled={action.isPending} aria-label={`Переместить отдел «${d.name}»`} title="Потяните, чтобы переместить отдел"
  onClick={event=>{if(event.detail===0)setDialog({type:'move',item:d})}}>
  <GripVertical className="size-4"/>
 </Button>}
 {d.effectiveArchived&&<CatalogStatusBadge archived label="Архив" />}
 {tenant.version==='v2' && d.effectiveArchived ? (manage&&d.archived&&!business.archived&&(!parent||!parent.effectiveArchived)&&<Tooltip><TooltipTrigger render={<Button type="button" variant="ghost" size="icon-sm" aria-label={`Восстановить отдел ${d.name}`} onClick={()=>setDialog({type:'restore',item:d})}/>}><ArchiveRestore/></TooltipTrigger><TooltipContent side="left">Восстановить отдел</TooltipContent></Tooltip>) : <ActionsMenu label={`Действия отдела ${d.name}`} actions={[
 ...(tenant.version==='v2'?[]:[{label:'Сотрудники',onSelect:()=>setDialog({type:'employees',item:d})}]),
 ...(active?[
 {label:'Добавить подотдел',onSelect:()=>setDialog({type:'create',parentId:d.id})},
 {label:'Переименовать',onSelect:()=>setDialog({type:'rename',item:d})},
 {label:'Выше',disabled:action.isPending||index<=0,onSelect:()=>attempt(()=>move(d,d.parentId||null,peers[index-1].id))},
 {label:'Ниже',disabled:action.isPending||index<0||index===peers.length-1,onSelect:()=>attempt(()=>move(d,d.parentId||null,peers[index+2]?.id||null))},
 {label:'На уровень выше',disabled:action.isPending||!parent,onSelect:()=>{if(parent){const upper=siblings(parent),i=upper.findIndex(x=>x.id===parent.id);attempt(()=>move(d,parent.parentId||null,upper[i+1]?.id||null))}}},
 {label:'Переместить…',onSelect:()=>setDialog({type:'move',item:d})},
 {label:'В архив',danger:true,onSelect:()=>setDialog({type:'archive',item:d})}
 ]:[]),
 ...(manage&&d.archived&&!business.archived&&(!parent||!parent.effectiveArchived)?[{label:'Восстановить',onSelect:()=>setDialog({type:'restore',item:d})}]:[])
 ]}/>}</div>{!d.effectiveArchived&&hiddenParentPath&&<p className="field-help department-parent-path">{hiddenParentPath}</p>}</div></li>
 {ends.map((branch,i)=><li key={branch.id} data-after-branch={branch.id} className="department-branch-drop"
 aria-hidden="true" style={{'--depth':depth-i-1} as CSSProperties}/>)}</Fragment>;
 })}</ul></div>}
 {dragging?<p role="status" className="field-help">{targetName?`${positionLabel} «${targetName}». ${drop?.zone==='inside'?'Подотдел':byId.get(drop!.id)?.parentId?'На том же уровне':'Отдельный отдел предприятия'}`:'Выберите место для отдела'}</p>:notice&&<p role="status" className="success-note">{notice}</p>}
 {dialog?.type==='restore' && tenant.version==='v2' && <DepartmentRestoreDialog tenant={tenant} businessId={business.id} item={dialog.item!} onDirty={onDirty} onClose={()=>setDialog(undefined)}/>}
 {dialog&&!(dialog.type==='restore'&&tenant.version==='v2')&&['create','rename','restore'].includes(dialog.type)&&<NameDialog title={dialog.type==='create'?'Добавить отдел':dialog.type==='restore'?'Восстановить отдел: проверьте наименование':'Переименовать отдел'} initial={dialog.item} onDirty={onDirty} onClose={()=>setDialog(undefined)} onSave={async(data,key)=>{const type=dialog.type;await action.mutateAsync({path:`/businesses/${business.id}/departments${type==='create'?'':`/${dialog.item!.id}${type==='restore'?'/restore':''}`}`,method:type==='rename'?'PATCH':'POST',data:{...data,...(type==='create'?{parentId:dialog.parentId||null}:{})},key:type==='create'?key:undefined});if(type==='create')revealParent(dialog.parentId);setDialog(undefined)}}/>}
 {dialog?.type==='archive'&&<ArchiveDialog department={tenant.version==='v2'} name={dialog.item!.name} onClose={()=>setDialog(undefined)} onSave={async()=>{await action.mutateAsync({path:`/businesses/${business.id}/departments/${dialog.item!.id}/archive`});if(tenant.version==='v2')await refreshEmployeeAssignmentViews(client,business.id);setDialog(undefined)}}/>}
 {dialog?.type==='move'&&<MoveDialog item={dialog.item!} all={all} onClose={()=>setDialog(undefined)} onSave={async parent=>{await move(dialog.item!,parent,null);setDialog(undefined)}}/>}
 {dialog?.type==='employees'&&<Modal title={`Сотрудники отдела «${dialog.item!.name}»`} onClose={()=>setDialog(undefined)}><AssignmentPanel tenant={tenant} business={business} department={dialog.item}/></Modal>}
 </CatalogPanel>;
}
function DepartmentConsequences({summary,mode}: {
 summary:components['schemas']['DepartmentRestoreSummary']; mode:'resume'|'clear';
}) {
 const {assignments,archivedPositions,restoredAssignments}=summary;
 if(!assignments)return mode==='resume'?'Приостановленных назначений нет.':'Вернётся только структура отдела.';
 if(mode==='clear')return <>Назначений к завершению — {assignments}. Все останутся в истории.</>;
 const merged=assignments>restoredAssignments;
 return <>
  {merged ? `Назначений после объединения — ${restoredAssignments} из ${assignments}.` : `Назначений к восстановлению — ${assignments}.`}
  {archivedPositions>0&&<span className="mt-1 block text-amber-800 dark:text-amber-300">
   Назначений с архивной должностью — {archivedPositions}. Сотрудники вернутся без этих должностей и связанных с ними прав.
  </span>}
  {merged&&<span className="mt-1 block">В каждом отделе у сотрудника останется одно назначение без должности вместо нескольких.</span>}
 </>;
}

function DepartmentRestoreDialog({tenant, businessId, item, onDirty, onClose}: {
 tenant: CatalogScope; businessId: string; item: Item; onDirty: Dirty; onClose: () => void;
}) {
 const path = `/businesses/${businessId}/departments/${item.id}`;
 const action = useAction(tenant);
 const client = useQueryClient();
 const preview = useQuery({
  queryKey: ['department-restore-preview', tenant.id, path],
  queryFn: ({signal}) => api<components['schemas']['WorkPreview']>(catalogPath(tenant, path + '/restore-preview'), {method: 'POST', signal}),
  retry: false, gcTime: 0, staleTime: Infinity,
 });
 const [name, setName] = useState(item.name);
 const [mode, setMode] = useState<'resume' | 'clear'>();
 const [discard, setDiscard] = useState(false);
 const keys = useRef(new Map<string, string>());
 const dirty = Boolean(mode) || name !== item.name;
 useEffect(() => { onDirty(dirty); return () => onDirty(false); }, [dirty, onDirty]);
 const close = () => { if (!action.isPending) { if (dirty) setDiscard(true); else onClose(); } };
 const title=useRef<HTMLHeadingElement>(null);
 const details = preview.isSuccess ? preview.data : undefined;
 const canSave = mode && preview.data?.allowedActions.includes(mode) && name.trim() && !action.isPending && !preview.isFetching && !preview.isError;
 async function save() {
  if (!canSave || !preview.data) return;
  const data = {mode, version: preview.data.version, name: name.trim()};
  const payload = JSON.stringify(data);
  const key = keys.current.get(payload) ?? crypto.randomUUID();
  keys.current.set(payload, key);
  try {
   await action.mutateAsync({path: path + '/restore', data, key});
   await refreshEmployeeAssignmentViews(client, businessId);
   onClose();
  } catch (error) {
   if (error instanceof APIError && (error.status === 403 || ['legacy_assignments','stale_preview'].includes(error.code))) {
    setMode(undefined);
    await preview.refetch();
   }
  }
 }
 return <><Dialog open onOpenChange={open=>{if(!open)close();}}>
  <DialogContent initialFocus={title} showCloseButton={!action.isPending} className="flex max-h-[92dvh] flex-col gap-0 overflow-hidden p-0 text-sm sm:max-w-lg">
   <DialogHeader className="px-4 pt-4 pb-3">
    <DialogTitle ref={title} tabIndex={-1} className="pr-6 leading-6 outline-none">Восстановить отдел</DialogTitle>
   </DialogHeader>
   <form className="flex min-h-0 flex-col" onSubmit={event => {event.preventDefault(); void save();}}>
    <div className="min-h-0 overflow-y-auto [scrollbar-gutter:stable] px-4 pb-4">
     <label className="mb-3 grid gap-1.5 text-[13px] text-muted-foreground">Наименование
      <CatalogInput required disabled={action.isPending || !details?.allowedActions.length} maxLength={200} value={name}
       className="h-8 px-2 text-sm text-foreground" onChange={event => setName(event.target.value)} />
     </label>
     {preview.isPending && <Busy/>}
     <QueryError error={preview.error} retry={() => void preview.refetch()}/>
     {details && <>
      <RadioGroup aria-label="Как восстановить отдел?" value={mode ?? null} onValueChange={value=>setMode(value as 'resume'|'clear')}>
       {(['resume','clear'] as const).map((value,index)=>{
        const locked=!details.allowedActions.includes(value);
        const summary=details.departmentRestore;
        const reason=value==='resume'?summary?.resumeBlocked:summary?.clearBlocked;
        const label=value==='resume'?'С назначениями':'Без назначений';
        return <label key={value} className={'flex gap-2.5 rounded-lg border px-3 py-2 transition-colors '+(locked?'bg-muted/50 cursor-not-allowed':mode===value?'cursor-pointer border-primary bg-accent':'cursor-pointer hover:bg-accent/70')}>
         <RadioGroupItem value={value} className="mt-0.5" disabled={action.isPending||locked} aria-label={label} aria-describedby={value+'-summary'}/>
         <span className="min-w-0">
          <span className={'block font-medium '+(locked?'text-muted-foreground':'')}>{label}</span>
          <span id={value+'-summary'} className="mt-0.5 block whitespace-pre-line text-[13px] leading-[1.4] text-muted-foreground">
           {summary?<DepartmentConsequences summary={summary} mode={value}/>:details.consequences?.[index]}
           {locked&&reason&&<span className="mt-1 block font-medium text-foreground">{reason}</span>}
          </span>
         </span>
        </label>
       })}
      </RadioGroup>
      {[...(!details.departmentRestore?details.blockedReasons??[]:[]),...(details.warnings??[])].map(message=><p className="mt-2" key={message}>{message}</p>)}
      <RestoreSubdepartments key={details.version} items={details.departmentRestore?.subdepartments} />
     </>}
     <ErrorMessage error={action.error}/>
    </div>
    <div className="grid shrink-0 grid-cols-2 gap-2 border-t px-4 py-3">
     <CatalogButton type="button" disabled={action.isPending} onClick={close}>Отмена</CatalogButton>
     <CatalogButton className="button primary" disabled={!canSave}>Восстановить</CatalogButton>
    </div>
   </form>
  </DialogContent>
 </Dialog>{discard && <Modal confirmation title="Отменить изменения?" onClose={() => setDiscard(false)}>
  <p>Отдел останется в архиве.</p><div className="form-actions"><CatalogButton onClick={onClose}>Отменить</CatalogButton>
  <CatalogButton onClick={() => setDiscard(false)}>Продолжить редактирование</CatalogButton></div></Modal>}</>;
}

function MoveDialog({item,all,onSave,onClose}:{item:Item;all:Item[];onSave:(parent:string|null)=>Promise<void>;onClose:()=>void}){
 const[parent,setParent]=useState(item.parentId||''),[error,setError]=useState<unknown>(),[saving,setSaving]=useState(false);const excluded=new Set([item.id]);let changed=true;while(changed){changed=false;for(const d of all){if(d.parentId&&excluded.has(d.parentId)&&!excluded.has(d.id)){excluded.add(d.id);changed=true}}}
 const path=(d:Item)=>{const names=[d.name],seen=new Set([d.id]);let p=d.parentId;while(p&&!seen.has(p)){seen.add(p);const parent=all.find(x=>x.id===p);if(!parent)break;names.unshift(parent.name);p=parent.parentId}return names.join(' / ')};
 return <Modal title={`Переместить «${item.name}»`} onClose={()=>{if(!saving)onClose()}}><form onSubmit={async e=>{e.preventDefault();setSaving(true);try{await onSave(parent||null)}catch(err){setError(err)}finally{setSaving(false)}}}><SelectField className="field" label="Новый родитель" value={parent} onValueChange={setParent}
 items={[{value:"",label:"Корень предприятия"},...all.filter(d=>!d.effectiveArchived&&!excluded.has(d.id)).map(d=>({value:d.id,label:path(d)}))]}/><p>Отдел вместе с подотделами будет добавлен в конец выбранного уровня.</p><ErrorMessage error={error}/><CatalogButton className="button primary" disabled={saving}>Переместить</CatalogButton></form></Modal>;
}

function AssignmentPanel({tenant,business,department}:{tenant:CatalogScope;business:Item;department?:Item}){
 const[adding,setAdding]=useState(false),[remove,setRemove]=useState<Assignment>();const path=`/businesses/${business.id}${department?`/departments/${department.id}`:''}/employees`;
 const query=useData<Assignments>(tenant,path+'?status=all'),action=useAction(tenant),manage=canManage(tenant.role)&&!business.archived&&!department?.effectiveArchived;
 return <CatalogPanel className="catalog-panel"><div className="catalog-toolbar"><h2>Сотрудники{department?' отдела':' предприятия'}</h2>{manage&&<CatalogButton className="button primary" onClick={()=>setAdding(true)}>Назначить сотрудника</CatalogButton>}</div><QueryError error={query.error} retry={()=>void query.refetch()}/><ErrorMessage error={action.error}/>{query.isPending?<Busy/>:query.data?.items.length?<ul className="catalog-link-list">{query.data.items.map(a=><li key={a.employeeId}><Link to={`/ecosystem/employees/${a.employeeId}`}>{a.employeeName}</Link>{manage&&<CatalogButton className="button" onClick={()=>setRemove(a)}>Снять назначение</CatalogButton>}</li>)}</ul>:<p className="empty">Нет назначенных сотрудников</p>}
 {adding&&<EmployeePicker tenant={tenant} excluded={new Set(query.data?.items.map(a=>a.employeeId))} onClose={()=>setAdding(false)} onSelect={async id=>{await action.mutateAsync({path:`${path}/${id}`,method:'PUT'});setAdding(false)}}/>}
 {remove&&<ConfirmAction title="Снять назначение?" text={department?`Сотрудник «${remove.employeeName}» останется в предприятии и других отделах.`:`Сотрудник «${remove.employeeName}» будет исключён из предприятия и всех его отделов, включая архивные. Карточка сотрудника сохранится.`} onClose={()=>setRemove(undefined)} onSave={async()=>{await action.mutateAsync({path:`${path}/${remove.employeeId}`,method:'DELETE'});setRemove(undefined)}}/>}</CatalogPanel>;
}
function ConfirmAction({title,text,onSave,onClose}:{title:string;text:string;onSave:()=>Promise<void>;onClose:()=>void}){const[error,setError]=useState<unknown>(),[saving,setSaving]=useState(false);return <Modal confirmation title={title} onClose={()=>{if(!saving)onClose()}}><p>{text}</p><ErrorMessage error={error}/><div className="form-actions"><CatalogButton className="button danger" disabled={saving} onClick={async()=>{setSaving(true);try{await onSave()}catch(err){setError(err)}finally{setSaving(false)}}}>Подтвердить</CatalogButton><CatalogButton className="button" disabled={saving} onClick={onClose}>Отмена</CatalogButton></div></Modal>}
function EmployeePicker({tenant,excluded,onSelect,onClose}:{tenant:CatalogScope;excluded:Set<string>;onSelect:(id:string)=>Promise<void>;onClose:()=>void}){
 const[search,setSearch]=useState(''),[offset,setOffset]=useState(0),[error,setError]=useState<unknown>(),[saving,setSaving]=useState(false);const query=useData<EmployeeList>(tenant,`/employees?search=${encodeURIComponent(search)}&limit=25&offset=${offset}`);
 return <Modal title="Выбрать сотрудника" onClose={()=>{if(!saving)onClose()}}><label className="field">Поиск сотрудников<CatalogInput autoFocus value={search} onChange={e=>{setSearch(e.target.value);setOffset(0)}}/></label><QueryError error={query.error} retry={()=>void query.refetch()}/><ErrorMessage error={error}/>{query.isPending?<Busy/>:query.data&&<><ul className="catalog-link-list">{query.data.items.map(e=><li key={e.id}><span>{e.fullName}<small className="muted"> · {e.email}</small></span><CatalogButton className="button" disabled={saving||excluded.has(e.id)} onClick={async()=>{setSaving(true);try{await onSelect(e.id)}catch(err){setError(err)}finally{setSaving(false)}}}>{excluded.has(e.id)?'Назначен':'Выбрать'}</CatalogButton></li>)}</ul>{!query.data.items.length&&<p>Сотрудники не найдены.</p>}<Pages total={query.data.total} offset={offset} onChange={setOffset}/></>}</Modal>;
}

function RelationPanel({tenant,item,kind}:{tenant:CatalogScope;item:Item;kind:Kind}){
 const other:Kind=kind==='businesses'?'organizations':'businesses',path=`/${kind}/${item.id}/${other}`;
 const[adding,setAdding]=useState(false),[status,setStatus]=useState(item.archived?'all':'active'),[offset,setOffset]=useState(0),[remove,setRemove]=useState<Item>();
 const query=useData<ItemList>(tenant,path+`?status=${status}&limit=25&offset=${offset}`),action=useAction(tenant),manage=canManage(tenant.role)&&!item.archived;
 return <CatalogPanel className="catalog-panel catalog-relations"><div className="catalog-toolbar"><h2>{title(other)}</h2><ArchiveFilter variant="default" value={status} onChange={s=>{setStatus(s);setOffset(0)}}/>{manage&&<CatalogButton className="button primary" onClick={()=>setAdding(true)}>Связать {kind==='businesses'?'организацию':'предприятие'}</CatalogButton>}</div><QueryError error={query.error} retry={()=>void query.refetch()}/><ErrorMessage error={action.error}/>{query.isPending?<Busy/>:query.data&&<><ul className="catalog-link-list">{query.data.items.map(link=>(
   <li key={link.id}>
     <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
       <Link to={`/ecosystem/${other}/${link.id}`}>{link.name}</Link>
       {link.effectiveArchived && <CatalogStatusBadge archived />}
     </div>
     {manage && !link.effectiveArchived && <CatalogButton className="button" onClick={()=>setRemove(link)}>Снять связь</CatalogButton>}
   </li>
 ))}</ul>{!query.data.items.length&&<p className="empty">Связей пока нет</p>}<Pages total={query.data.total} offset={offset} onChange={setOffset}/></>}
 {adding&&<ItemPicker tenant={tenant} kind={other} onClose={()=>setAdding(false)} onSelect={async id=>{await action.mutateAsync({path:`${path}/${id}`,method:'PUT'});setAdding(false)}}/>}
 {remove&&<ConfirmAction title="Снять связь?" text={`Связь с «${remove.name}» будет снята. Оба объекта сохранятся.`} onClose={()=>setRemove(undefined)} onSave={async()=>{await action.mutateAsync({path:`${path}/${remove.id}`,method:'DELETE'});setRemove(undefined)}}/>}</CatalogPanel>;
}
function ItemPicker({tenant,kind,onSelect,onClose}:{tenant:CatalogScope;kind:Kind;onSelect:(id:string)=>Promise<void>;onClose:()=>void}){
 const[search,setSearch]=useState(''),[offset,setOffset]=useState(0),[error,setError]=useState<unknown>(),[saving,setSaving]=useState(false);const query=useData<ItemList>(tenant,`/${kind}?status=active&limit=25&offset=${offset}&search=${encodeURIComponent(search)}`);
 return <Modal title={`Выбрать: ${title(kind)}`} onClose={()=>{if(!saving)onClose()}}><label className="field">Поиск<CatalogInput autoFocus value={search} onChange={e=>{setSearch(e.target.value);setOffset(0)}}/></label><QueryError error={query.error} retry={()=>void query.refetch()}/><ErrorMessage error={error}/>{query.isPending?<Busy/>:query.data&&<><ul className="catalog-link-list">{query.data.items.map(item=><li key={item.id}><span>{item.name}{item.inn?` · ${item.inn}`:''}</span><CatalogButton className="button" disabled={saving} onClick={async()=>{setSaving(true);try{await onSelect(item.id)}catch(err){setError(err)}finally{setSaving(false)}}}>Выбрать</CatalogButton></li>)}</ul>{!query.data.items.length&&<p>Ничего не найдено.</p>}<Pages total={query.data.total} offset={offset} onChange={setOffset}/></>}</Modal>;
}
