listA = [3, 5, 9, 'DEC']; listB = [-6, 'Man', True, 23]
for i in range(len(listA)):
    print('index:%d, value:%s'%(i,listA[i]))

for e in listB:
    print(e)

d1={'Mike': 32, 'John':33, 'Adam':40}
print(d1)
print(d1['Mike'])
d1['BJ']='Beijing, 203'; print(d1)
d1['Mike']=30; print(d1)
d2={}
d2['Address']="1000 7th Ave"
d1.update(d2);print(d1)
d1.pop('Address'); print(d1)
print('Adam' in d1)

for e in d1.values():
    if(e==40):
        print(e, 'found iT')

for e in d1.keys():
    if(e=='Mike'):
        print("got it")

for e in d1:
    if(d1[e])==40:
        print('Find it!!!')

s1=set([1,3,5,7,9,11])
print("set s1:%s" % (s1))
print(s1)

s1=set ([4, 5, 6, 7])
s2=set([2,4,6,8])
s3=s1 & s2
print(s3)

s=0
for i in range(1,101):
    s+=i
print(s)

# 5.1 create a function accepts 2 parameter (the 2nd has a default value 5), return sum and reduce value
def f1(a,b=5):
    return(a+b, a-b)

a,b=f1(15,3)
print(a,b)
l1 = [3, 5, 9]

def f2(plist):
    s=0
    for e in plist:
        s+=e
    return(s)

s=f2(l1)
print(s)

pa1 = {'name': 'Bob', 'age': 55, 'city': 'Beijing', 'job': 'Engineer'}
def f3(pdict):
    for e in pdict:
        print("index:%s, value:%s" % (e,pdict[e]) )

f3(pa1)

def f4(a,b,plist,pdict):
    s=0
    for e in plist:
        s+=e
    for e in pdict:
        print("index:%s, value:%s" % (e,pdict[e]) )
    return(a+b, a-b,s)

d,e,f=f4(15,3,l1,pa1)
print(d,e,f)

list3 = [0,1, 2, 5, 5, 6, 9, 10, 15]
def f5(plist):
    rl=[]
    for e in plist:
        if(e%2==0):
            rl.append(e)
    return rl

print(f5(list3))

# datastructure
class cStack():
    def __init__(self,pl=[]):
        self.ml=pl
    def push(self,value):
        self.ml.append(value)
    def pop(self):
        self.ml.pop()
    def __str__(self):
        return(str(self.ml))

list3 = [0,1, 2, 5]
ms=cStack(list3)
print(ms)
ms.pop(); print(ms)
ms.push(9); print(ms)

ms=cStack()
ms.push(4)
ms.push(5)
ms.push(9)
print(ms)

class cQueue():
    def __init__(self, pl=[]):
        self.ml=pl
    def push(self,value):
        self.ml.append(value)
    def pop(self):
        self.ml.pop(0)
    def pop_end(self):
        self.ml.pop()
    def get(self,index):
        return(self.ml[index])
    def size(self):
        return(len(self.ml))
    def isEmpty(self):
        return(len(self.ml)==0)
    def __str__(self):
        return(str(self.ml))
    
q1=cQueue()
q1.push(3);q1.push(35);q1.push(13);q1.push(23)
print(q1)
print(q1.size())
print(q1.get(2))
q1.pop();print(q1)
q1.pop_end();print(q1)
print(q1.isEmpty())
    
