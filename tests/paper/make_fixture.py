from pathlib import Path
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import letter
import json
import math
import sys

ROOT=Path(__file__).resolve().parent
APP=ROOT.parents[1]/'software'
sys.path.insert(0,str(APP))
from paper_source import intake
from paper_flow import normalize_anchor, source_reference

sample=APP/'sample/paper-demo.pdf'
A,d,w=1.2,0.15,2.0
def value(t,scale=1,delta=0):return A*scale*math.exp(-(d+delta)*t)*math.cos(w*t)
groups={'baseline':[0,0.4,0.8,1.2,1.6,2.0],'training':[0.25,0.75,1.25,1.75],'validation':[0.35,0.95,1.55]}
tol='Verification uses absolute tolerance 0.000010 m.'
first=[
'SYNTHETIC PAPER - numerical workflow example',
'This is a supplied exercise, not a published research article.',
'A damped oscillator and a two-parameter revision',
'Baseline equation: ydd + 2*d*yd + (d*d + omega*omega)*y = 0.',
'Initial conditions: y(0)=A and yd(0)=-d*A.',
'Analytic reference: y(t)=A*exp(-d*t)*cos(omega*t).',
'A=1.200000 m; d=0.150000 1/s; omega=2.000000 rad/s.',
'Numerical solver: DOP853; rtol=1e-11; atol=1e-12.',
'Revision: A_r=s*A, d_r=d+delta; use revised initial conditions.',
'Fit s and delta only on the four training cases on page 2.',
'Parameter bounds: 0.5<=s<=2.0; -0.1<=delta<=0.5.',
'Disable revision with s=1.0 and delta=0.0.',
'Validation cases are distinct from training and held out from fitting.',
tol,
'Evidence boundary: all observations and conclusions here are synthetic.'
]
second=['SYNTHETIC PAPER - source table and declared validation split',tol]
records=[]
for role,times in groups.items():
 for t in times:
  raw=f'{value(t,1 if role=="baseline" else 1.15,0 if role=="baseline" else 0.08):.6f}'
  line=f'{role} t={t:.2f} s; y={raw} m; A=1.2; d=0.15; omega=2.0.'
  second.append(line)
  records.append((role,t,raw,line))
second+=['The known synthetic revision is s=1.15 and delta=0.08 1/s.',
         'These values are stated for exercise provenance; fit uses training rows only.',
         'No external experiment, DOI or general engineering claim is supplied.']
c=canvas.Canvas(str(sample),pagesize=letter)
for page_lines in [first,second]:
 c.setFont('Helvetica-Bold',15);c.drawString(45,748,page_lines[0]);c.setFont('Helvetica',10.2)
 y=714
 for line in page_lines[1:]:
  c.drawString(45,y,line);y-=25
 c.showPage()
c.save()
source=intake('paper-demo.pdf',sample.read_bytes())
assert len(source['chunks'])==1
ref=lambda page,quote,locator='':source_reference({'page':page,'quote':quote,'locator':locator},source,[1,2])
part={'index':0,'pages':[1,2],'title':'合成演示：阻尼振子与双参数改进','summary':'这是一份明确标注的两页合成文献。根据微分方程重建基准，用四个训练工况联合标定幅值和阻尼修正，再检查三个未参与标定的工况以及关闭新机制的退化行为。不是实际发表文献。','images_used':[],
      'equations':[{'text':first[3],'latex':r'\ddot y+2d\dot y+(d^2+\omega^2)y=0','role':'基准微分方程','source':ref(1,first[3],'基准公式')},
                   {'text':first[5],'latex':r'y(t)=A\exp(-dt)\cos(\omega t)','role':'原文给出的解析参照，不替代数值求解','source':ref(1,first[5])}],
      'parameters':[{'name':n,'value':v,'unit':u,'source':ref(1,first[6])} for n,v,u in [('A','1.2','m'),('d','0.15','1/s'),('omega','2.0','rad/s')]],
      'conditions':[{'text':first[4],'source':ref(1,first[4])}],
      'algorithm':[{'text':first[7],'source':ref(1,first[7])}],
      'anchors':[], 'directions':[{'title':'联合标定幅值与阻尼修正','mechanism':'在原模型接口中加入 s 和 delta，以四个训练工况拟合。','test':'使用原文明确留出的工况比较误差，并检查 s=1、delta=0 恢复原基准。'}],
      'gaps':['本示例全为合成数据，没有真实工程适用性或真实文献查新证据。']}
for i,(role,t,raw,line) in enumerate(records):
 part['anchors'].append(normalize_anchor({'label':f'{role}: t={t:g}s','role':role,'kind':'A','inputs':{'t':t,'A':A,'d':d,'omega':w},'expected':{'y':float(raw)},'raw_values':{'y':raw},'output_units':{'y':'m'},'source':{'page':2,'quote':line,'locator':'合成数值表'},'tolerances':{'y':{'absolute':1e-5,'relative':0,'basis':tol}},'independence':'原文声明与训练工况分离。' if role=='validation' else ''},source,[1,2],[],f'c0-a{i}'))
code='''import math
import numpy as np
from scipy.integrate import solve_ivp
from scipy.optimize import least_squares

def _solve(inputs, scale=1.0, adjustment=0.0):
    t=float(inputs['t']); a=float(inputs['A'])*scale
    damping=float(inputs['d'])+adjustment; omega=float(inputs['omega'])
    if t == 0.0: return a
    def rhs(time, state):
        return [state[1], -2*damping*state[1]-(damping*damping+omega*omega)*state[0]]
    sol=solve_ivp(rhs,(0,t),[a,-damping*a],method='DOP853',rtol=1e-11,atol=1e-12,t_eval=[t])
    if not sol.success: raise ValueError(sol.message)
    return float(sol.y[0,-1])

def baseline(inputs):
    return {'y':_solve(inputs)}

def revised(inputs, parameters):
    return {'y':_solve(inputs,float(parameters['amplitude_scale']),float(parameters['damping_adjust']))}

def fit(training):
    def residual(parameters):
        return np.array([_solve(row['inputs'],float(parameters[0]),float(parameters[1]))-float(row['expected']['y']) for row in training])
    fitted=least_squares(residual,[1.0,0.0],bounds=([0.5,-0.1],[2.0,0.5]),gtol=1e-12,ftol=1e-12,xtol=1e-12)
    if not fitted.success: raise ValueError(fitted.message)
    return {'amplitude_scale':float(fitted.x[0]),'damping_adjust':float(fitted.x[1])}
'''
base_m='''function out=baseline(inputs)
t=inputs.t; a=inputs.A; d=inputs.d; w=inputs.omega;
if t==0, value=a; else
 [~, y]=ode45(@(t,y)[y(2);-2*d*y(2)-(d*d+w*w)*y(1)],[0,t],[a;-d*a],odeset('RelTol',1e-11,'AbsTol',1e-12)); value=y(end,1);
end
out=struct('y',value);
end
'''
rev_m='''function out=revised(inputs,parameters)
inputs.A=inputs.A*parameters.amplitude_scale;
inputs.d=inputs.d+parameters.damping_adjust;
out=baseline(inputs);
end
'''
fit_m='''function p=fit_model(training)
params=fminsearch(@(v)err(v,training),[1,0],optimset('TolX',1e-10,'TolFun',1e-12,'Display','off'));
p=struct('amplitude_scale',params(1),'damping_adjust',params(2));
end
function value=err(v,training)
value=0;
for i=1:numel(training)
 y=revised(training(i).inputs,struct('amplitude_scale',v(1),'damping_adjust',v(2)));
 value=value+(y.y-training(i).expected.y)^2;
end
end
'''
program={'code':code,'description':'按原文 DOP853 方法实际求解二阶微分方程，联合标定两个参数，再独立比较数值输出。','default_parameters':{'amplitude_scale':1.0,'damping_adjust':0.0},'rollback_parameters':{'amplitude_scale':1.0,'damping_adjust':0.0},'case_ids':[r['id'] for r in part['anchors']],'matlab_files':{'baseline.m':base_m,'revised.m':rev_m,'fit_model.m':fit_m},'notes':['示例拆解与代码为明确标注的预置内容，不声称由本次 AI 生成。','MATLAB 采用 ode45；尚未在本机 MATLAB 中执行，需单独核对。']}
(APP/'sample/paper-demo.json').write_text(json.dumps({'parts':{'0':part},'program':program},ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
(ROOT/'fixture-program.json').write_text(json.dumps(program,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print({'pages':source['page_count'],'chunks':len(source['chunks']),'anchors':len(part['anchors']),'pdf_bytes':sample.stat().st_size})
