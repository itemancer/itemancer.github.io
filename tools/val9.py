# Augments: do runs from before the update help, and is there a best augment for a souvenir? Judged on unseen random runs after the update
import sys,json,collections,numpy as np,time,multiprocessing
multiprocessing.set_start_method('fork'); sys.path.insert(0,'tools'); import midway_builds as M
t0=time.time(); texts=json.load(open('tools/midway_souvenirs.json',encoding='utf-8')); words=json.load(open('tools/midway_augments.json',encoding='utf-8')); known=words['abilities']
heroes,_,players,aug=M.load('rows','/tmp/hf',set(texts)); H=sorted(heroes); rng=np.random.default_rng(21); folds=4
ids=np.array(sorted({r[0] for h in H for r in heroes[h] if r[7]==M.NEW})); part=dict(zip(ids.tolist(),rng.integers(0,folds,len(ids)).tolist()))
print('read',round(time.time()-t0),'s; runs',{k:len({r[0] for h in H for r in heroes[h] if r[7]==k}) for k in (1,2,3)},flush=True)
keys=sorted(texts,key=len,reverse=True)
def owner(a):
    s=a[6:].replace('_',''); return next((k for k in keys if s.startswith(k)),None)
names={a for v in aug.values() for _,d in v for a in d}; own={a:owner(a) for a in names if a.startswith('relic_')}; per=collections.Counter(own.values()); print('souvenir augments',len(own),'without a souvenir',sum(v is None for v in own.values()),'souvenirs with 2 or more',sum(n>1 for k,n in per.items() if k),flush=True)
def table(runs):      # per run: extra wins, kind, [(item, augments)], ability augments, souvenir augments, souvenirs
    e=np.zeros(len(runs)); k=np.array([r[7] for r in runs]); held=[aug[r[0],r[5]] for r in runs]
    for kind in set(k.tolist()):
        i=np.nonzero(k==kind)[0]; e[i]=M.augment_extra([runs[j] for j in i],[held[j] for j in i])
    out=[]
    for r,x,kind,h in zip(runs,e,k,held):
        pre=r[6][14:]+'_'; names={a for _,d in h for a in d}
        out.append((float(x),int(kind),h,[a for a in names if a.startswith(pre) and a in known],[a for a in names if a in own],players[r[0],r[5]][4],r[2],r[0]))
    return out
wm=lambda v,w: float(np.average(v,weights=w))
def contrast(rows,least):       # {(group, option): [gain, luck, effective runs with it]} from (group, options held, all options, extra, weight)
    f=collections.defaultdict(lambda:([],[]))
    for g,has,every,e,w in rows:
        for a in every: q=f[g,a,a in has]; q[0].append(e); q[1].append(w)
    out={}
    for g,a in {k[:2] for k in f}:
        y,n=f[g,a,True],f[g,a,False]; ny,nn=sum(y[1]),sum(n[1])
        if min(ny,nn)>=60: out[g,a]=(wm(*y)-wm(*n),1.96*(np.var(y[0])/ny+np.var(n[0])/nn)**.5,ny)
    return out
KIND=list(M.ITEM_AUGMENTS); options=collections.defaultdict(list); [options[s].append(a) for a,s in own.items() if s]
def item_rows(T,w): return ((i,d.keys(),KIND,x,w if k==1 else 1) for rows in T.values() for x,k,h,*_ in rows if w or k!=1 for i,d in h)
def relic_rows(T,w): return ((s,set(sv),options[s],x,w if k==1 else 1) for rows in T.values() for x,k,h,ab,sv,held,won,m in rows if w or k!=1 for s in held if len(options[s])>1)
def best(c,least=300,low=.02):
    top={}
    for (g,a),(gain,luck,n) in c.items():
        v=gain*n/(n+150)
        if v>top.get(g,(0,))[0]: top[g]=(v,a,gain,luck,n)
    return {g:(a,gain) for g,(v,a,gain,luck,n) in top.items() if gain>=low and gain>luck and n>=least}
def top3(rows,w,least):
    s=collections.defaultdict(lambda:[0,0])
    for x,k,h,ab,*_ in rows:
        c=w if k==1 else 1
        for a in ab if c else (): s[a][0]+=c*x; s[a][1]+=c
    return sorted((a for a in s if s[a][1]>=least),key=lambda a:(-s[a][0]/(s[a][1]+M.AUGMENT_SHRINK),a))[:3]
av=lambda v:100*np.average([x[0] for x in v],weights=[x[1] for x in v]) if v else float('nan')
def work(w):
    R=collections.defaultdict(list)
    for f in range(folds):
        A={h:table([r for r in heroes[h] if part.get(r[0])!=f]) for h in H}; B={h:table([r for r in heroes[h] if part.get(r[0])==f]) for h in H}
        for what,rows in (('item',item_rows),('souvenir',relic_rows)):
            got,c=best(contrast(rows(A,w),60)),contrast(rows(B,1),20); R[what+' n'].append((len(got)/100,1))
            for g,(a,gain) in got.items():
                if (g,a) in c: R[what+' said'].append((gain,c[g,a][2])); R[what+' real'].append((c[g,a][0],c[g,a][2])); R[what+' right'].append((float(c[g,a][0]>0),1))
        for h in H:
            pick=top3(A[h],w,M.AUGMENT_RUNS); win=collections.Counter(a for x,k,_,ab,_,_,won,_ in A[h] if won and k!=1 for a in ab); usual=sorted(win,key=lambda a:(-win[a],a))[:3]
            g=np.random.default_rng(1); ms=sorted({r[7] for r in A[h]}); seen=[]
            for _ in range(6):
                half=dict(zip(ms,g.integers(0,2,len(ms)))); S=[[r for r in A[h] if half[r[7]]==s] for s in (0,1)]
                for a,b in (S,S[::-1]):
                    p=top3(a,w,M.AUGMENT_RUNS//2); seen+=[r[0] for r in b if r[1]!=1 for q in p if q in r[3]]
            sure=bool(seen) and np.mean(seen)>=M.SURE; R['sure n'].append((sure*.31,1))
            for name,three in (('top3',pick),('usual',usual),('shown',pick if sure else usual)):
                y=[r[0] for r in B[h] for a in three if a in r[3]]
                if y: R[name].append((np.mean(y),len(y))); R[name+' flat'].append((np.mean(y),1)); sure and R[name+' sure'].append((np.mean(y),len(y))); (not sure) and R[name+' unsure'].append((np.mean(y),len(y)))
    return f"before counts {w}: items with a best one {av(R['item n']):.1f}, said {av(R['item said']):.2f} real {av(R['item real']):.2f} right way {av(R['item right']):.0f}% | souvenirs with a best one {av(R['souvenir n']):.1f}, said {av(R['souvenir said']):.2f} real {av(R['souvenir real']):.2f} ({sum(x[1] for x in R['souvenir real']):.0f} runs) right way {av(R['souvenir right']):.0f}% | abilities: sure heroes {av(R['sure n']):.1f}; real of best three {av(R['top3']):.2f} (each hero the same {av(R['top3 flat']):.2f}), most held three {av(R['usual']):.2f} ({av(R['usual flat']):.2f}), as shown {av(R['shown']):.2f} ({av(R['shown flat']):.2f}); sure heroes: best {av(R['top3 sure']):.2f} usual {av(R['usual sure']):.2f}; other heroes: best {av(R['top3 unsure']):.2f} usual {av(R['usual unsure']):.2f}"
with multiprocessing.Pool(4,maxtasksperchild=1) as pool:
    for x in pool.imap(work,(0,.1,.25,.5,1),chunksize=1): print(x,flush=True)
c=contrast(relic_rows({h:table(heroes[h]) for h in H},0),60); b=best(c); print('souvenirs with a best augment, all runs after the update:',len(b),[(g,a[6:],round(x,3)) for g,(a,x) in sorted(b.items(),key=lambda t:-t[1][1])][:40])
print(round(time.time()-t0),'s')
