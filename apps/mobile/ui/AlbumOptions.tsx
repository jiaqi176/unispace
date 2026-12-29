import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {AnimatedIcon} from './animated-icon';
import {colors} from '../Theme';
import {Pressable} from './Controls';
import {Entrance, MotionModal} from './Motion';

export const views = {standard:'标准', day:'日', month:'月', year:'年'} as const;
export const types = {all:'全部', image:'仅图片', video:'仅视频'} as const;
export const statuses = {all:'全部', pending:'未备份', done:'已备份'} as const;
const sorts = {created:'按创建时间', taken:'按拍摄时间'} as const;
export type Options = {
  view:keyof typeof views;
  type:keyof typeof types;
  status:keyof typeof statuses;
  sort:keyof typeof sorts;
  asc:boolean;
};
export const defaultOptions:Options = {view:'standard', type:'all', status:'all', sort:'taken', asc:false};

function Choices<K extends string>({title, choices, value, choose}: {
  title:string; choices:Record<K, string>; value:K; choose:(value:K) => void;
}) {
  return <View style={styles.group}>
    <Text style={styles.label}>{title}</Text>
    <View style={styles.row}>
      {(Object.keys(choices) as K[]).map(key => <Pressable key={key} accessibilityRole="button"
        accessibilityState={{selected:value === key}} onPress={() => choose(key)}
        style={[styles.choice, value === key && styles.selected]}>
        <Text style={styles.choiceText}>{choices[key]}</Text>
      </Pressable>)}
    </View>
  </View>;
}

export default function AlbumOptions({open, cloud, value, change, close}: {
  open:boolean; cloud:boolean; value:Options; change:(patch:Partial<Options>) => void; close:() => void;
}) {
  return <MotionModal transparent visible={open} onRequestClose={close}>
    <SafeAreaView style={styles.overlay}>
      <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={close}/>
      <Entrance variant="sheet" style={styles.sheet} accessibilityViewIsModal>
        <View style={styles.header}>
          <Text accessibilityRole="header" style={styles.heading}>浏览设置</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="关闭浏览设置" style={styles.close} onPress={close}>
            <AnimatedIcon name="xSquare" color={colors.ink} size={20}/>
          </Pressable>
        </View>
        <Choices title="视图" choices={views} value={value.view} choose={view => change({view})}/>
        <Choices title="类型" choices={types} value={value.type} choose={type => change({type})}/>
        {cloud ? <>
          <Choices title="排序" choices={sorts} value={value.sort} choose={sort => change({sort})}/>
          <Choices title="顺序" choices={{asc:'正序', desc:'倒序'}} value={value.asc ? 'asc' : 'desc'} choose={order => change({asc:order === 'asc'})}/>
        </> : <Choices title="备份状态" choices={statuses} value={value.status} choose={status => change({status})}/>}
      </Entrance>
    </SafeAreaView>
  </MotionModal>;
}

const styles = StyleSheet.create({
  overlay:{flex:1, justifyContent:'flex-end', paddingHorizontal:12, paddingBottom:10, backgroundColor:'rgba(27,33,41,0.35)'},
  sheet:{padding:18, gap:18, borderRadius:22, backgroundColor:colors.cardStrong},
  header:{flexDirection:'row', justifyContent:'space-between', alignItems:'center'},
  heading:{fontSize:18, fontWeight:'600', color:colors.ink},
  close:{width:44, height:44, borderRadius:22, alignItems:'center', justifyContent:'center', backgroundColor:colors.content},
  group:{gap:8},
  label:{fontSize:13, color:colors.ink2},
  row:{flexDirection:'row', gap:6},
  choice:{flex:1, minHeight:45, justifyContent:'center', alignItems:'center', borderRadius:12, paddingHorizontal:4, borderWidth:1, borderColor:colors.content, backgroundColor:colors.content},
  selected:{borderColor:colors.accentStrong, backgroundColor:colors.accentSoft},
  choiceText:{textAlign:'center', color:colors.ink, fontSize:13, fontWeight:'500'},
});
